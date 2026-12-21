import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { sanitizeRichText } from "@/lib/sanitize";
import { stripHtml } from "@/lib/utils";
import { authProcedure, baseProcedure, createTRPCRouter } from "../init";

const authorSelect = {
  id: true,
  username: true,
  avatar: true,
  role: true,
  ranks: true,
  _count: { select: { posts: true, comments: true } },
} as const;

export const commentRouter = createTRPCRouter({
  list: baseProcedure
    .input(z.object({ postId: z.string() }))
    .query(async ({ ctx, input }) => {
      const rows = await prisma.comment.findMany({
        where: { postId: input.postId },
        orderBy: { createdAt: "asc" },
        // shortcut: first 300 comments only, add cursor paging when a thread passes that
        take: 300,
        include: {
          author: { select: authorSelect },
          _count: { select: { likes: true } },
          likes: ctx.user
            ? { where: { userId: ctx.user.id }, select: { id: true } }
            : false,
        },
      });
      return rows.map(({ likes, content, ...c }) => ({
        ...c,
        content: sanitizeRichText(content),
        likeCount: c._count.likes,
        liked: Array.isArray(likes) && likes.length > 0,
      }));
    }),

  create: authProcedure
    .input(z.object({ postId: z.string(), content: z.string().max(20_000) }))
    .mutation(async ({ ctx, input }) => {
      if (!stripHtml(input.content).trim()) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "ข้อความของคุณว่างเปล่า?",
        });
      }
      await prisma.comment
        .create({
          data: {
            postId: input.postId,
            authorId: ctx.user.id,
            content: sanitizeRichText(input.content),
          },
        })
        .catch((e) => {
          if ((e as { code?: string }).code === "P2003")
            throw new TRPCError({ code: "NOT_FOUND" });
          throw e;
        });
      return { ok: true };
    }),

  update: authProcedure
    .input(z.object({ id: z.string(), content: z.string().min(1).max(20_000) }))
    .mutation(async ({ ctx, input }) => {
      const c = await prisma.comment.findUnique({ where: { id: input.id } });
      if (!c) throw new TRPCError({ code: "NOT_FOUND" });
      if (c.authorId !== ctx.user.id && ctx.user.role !== "ADMIN") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      await prisma.comment.update({
        where: { id: input.id },
        data: { content: sanitizeRichText(input.content) },
      });
      return { ok: true };
    }),

  delete: authProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const c = await prisma.comment.findUnique({ where: { id: input.id } });
      if (!c) throw new TRPCError({ code: "NOT_FOUND" });
      if (c.authorId !== ctx.user.id && ctx.user.role !== "ADMIN") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      await prisma.comment.delete({ where: { id: input.id } });
      return { ok: true };
    }),

  toggleLike: authProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const data = { userId: ctx.user.id, commentId: input.id };
      const { count } = await prisma.like.deleteMany({ where: data });
      if (count) return { liked: false };
      try {
        await prisma.like.create({ data });
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === "P2003") throw new TRPCError({ code: "NOT_FOUND" });
        if (code !== "P2002") throw e;
      }
      return { liked: true };
    }),
});
