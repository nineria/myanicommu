import { z } from "zod";
import { bustPublicCache, cached } from "@/lib/cache";
import { prisma } from "@/lib/db";
import { sanitizeRichText } from "@/lib/sanitize";
import { adminProcedure, baseProcedure, createTRPCRouter } from "../init";

const input = z.object({
  title: z.string().min(1),
  titleLink: z.string().default(""),
  header: z.string().default(""),
  headerLink: z.string().default(""),
  body: z.string().min(1),
});

const listHomePosts = cached("homePost.list", async () => {
  const rows = await prisma.homePost.findMany({
    orderBy: { createdAt: "asc" },
    take: 10,
    include: { author: { select: { username: true } } },
  });
  return rows.map((r) => ({ ...r, body: sanitizeRichText(r.body) }));
});

export const homePostRouter = createTRPCRouter({
  list: baseProcedure.query(() => listHomePosts()),

  create: adminProcedure.input(input).mutation(async ({ ctx, input }) => {
    const row = await prisma.homePost.create({
      data: {
        ...input,
        body: sanitizeRichText(input.body),
        authorId: ctx.user.id,
      },
    });
    bustPublicCache();
    return row;
  }),

  update: adminProcedure
    .input(input.extend({ id: z.string() }))
    .mutation(async ({ input: { id, ...data } }) => {
      const row = await prisma.homePost.update({
        where: { id },
        data: { ...data, body: sanitizeRichText(data.body) },
      });
      bustPublicCache();
      return row;
    }),

  delete: adminProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      const row = await prisma.homePost.delete({ where: { id: input.id } });
      bustPublicCache();
      return row;
    }),
});
