import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { PostKind, Prisma } from "@/generated/prisma/client";
import { getBlur, getBlurMap } from "@/lib/blur";
import { bustPublicCache, cached } from "@/lib/cache";
import { KIND_BY_TAG } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { imageUrlSchema } from "@/lib/images";
import { sanitizeRichText } from "@/lib/sanitize";
import { stripHtml } from "@/lib/utils";
import {
  adminProcedure,
  authProcedure,
  baseProcedure,
  createTRPCRouter,
} from "../init";

const tagSchema = z.object({
  label: z.string().max(50),
  colorFrom: z.string().max(30),
  colorTo: z.string().max(30),
});

const postInput = z.object({
  title: z
    .string()
    .min(10, "หัวข้อโพสต์ต้องมีอย่างน้อย 10 ตัวอักษร")
    .max(120, "หัวข้อโพสต์ต้องไม่เกิน 120 ตัวอักษร"),
  tags: z.array(tagSchema).min(1, "กรุณาเลือกประเภทของโพสต์").max(5),
  genres: z.array(z.string().max(50)).max(20).default([]),
  image: imageUrlSchema,
  content: z.string().min(1).max(200_000),
  credit: z.string().max(200).default(""),
});

export const postCardSelect = {
  id: true,
  title: true,
  image: true,
  tags: true,
  kind: true,
  genres: true,
  createdAt: true,
  author: { select: { username: true, avatar: true } },
  _count: { select: { likes: true, comments: true } },
} satisfies Prisma.PostSelect;

type CardRow = Prisma.PostGetPayload<{ select: typeof postCardSelect }>;

export type PostCard = {
  id: string;
  title: string;
  image: string;
  /** tiny blur-up placeholder for `image` (null for external urls) */
  blur: string | null;
  kind: PostKind;
  tags: z.infer<typeof tagSchema>[];
  genres: string[];
  createdAt: Date;
  author: { username: string; avatar: string | null };
  likes: number;
  comments: number;
  stars: number;
};

export function toPostCard(
  p: CardRow,
  blur?: string,
  stars?: number,
): PostCard {
  return {
    id: p.id,
    title: p.title,
    image: p.image,
    blur: blur ?? null,
    kind: p.kind,
    tags: p.tags as PostCard["tags"],
    genres: p.genres,
    createdAt: p.createdAt,
    author: p.author,
    likes: p._count.likes,
    comments: p._count.comments,
    stars: stars ? Math.round(stars * 10) / 10 : 0,
  };
}

/** Maps rows to cards, attaching each image's stored blur placeholder in one query. */
export async function toPostCards(rows: CardRow[]): Promise<PostCard[]> {
  const [blurs, avgs] = await Promise.all([
    getBlurMap(rows.map((r) => r.image)),
    prisma.star.groupBy({
      by: ["postId"],
      where: { postId: { in: rows.map((r) => r.id) } },
      _avg: { value: true },
    }),
  ]);
  const avgById = new Map(avgs.map((a) => [a.postId, a._avg.value ?? 0]));
  return rows.map((r) => toPostCard(r, blurs.get(r.image), avgById.get(r.id)));
}

function kindOf(tags: { label: string }[]): PostKind {
  return KIND_BY_TAG[tags[0]?.label ?? ""] ?? "GENERAL";
}

type ListInput = { kind?: PostKind; q?: string; take: number };
type PageInput = {
  kind?: PostKind;
  q?: string;
  page: number;
  pageSize: number;
};

async function listPosts(input: ListInput) {
  const rows = await prisma.post.findMany({
    where: {
      ...(input.kind ? { kind: input.kind } : {}),
      ...(input.q ? { title: { contains: input.q, mode: "insensitive" } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: input.take,
    select: postCardSelect,
  });
  return toPostCards(rows);
}
const listPostsCached = cached("post.list", listPosts);

async function listPostPage(input: PageInput) {
  const where: Prisma.PostWhereInput = {
    ...(input.kind ? { kind: input.kind } : {}),
    ...(input.q ? { title: { contains: input.q, mode: "insensitive" } } : {}),
  };
  const total = await prisma.post.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / input.pageSize));
  const page = Math.min(input.page, pageCount);
  const rows = await prisma.post.findMany({
    where,
    orderBy: { createdAt: "desc" },
    skip: (page - 1) * input.pageSize,
    take: input.pageSize,
    select: postCardSelect,
  });
  return { items: await toPostCards(rows), total, page, pageCount };
}
const listPostPageCached = cached("post.listPage", listPostPage);

async function topReviews() {
  const rows = await prisma.post.findMany({
    where: { kind: "REVIEW" },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: {
      id: true,
      title: true,
      content: true,
      createdAt: true,
      author: { select: { username: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    username: r.author.username,
    createdAt: r.createdAt,
    excerpt: stripHtml(r.content).slice(0, 200),
  }));
}
const topReviewsCached = cached("post.topReviews", topReviews);

const siteStatsCached = cached("post.siteStats", async () => {
  const [posts, members] = await Promise.all([
    prisma.post.count(),
    prisma.user.count(),
  ]);
  return { posts, members };
});

export const postRouter = createTRPCRouter({
  list: baseProcedure
    .input(
      z
        .object({
          kind: z.enum(["NEWS", "REVIEW", "QNA", "GENERAL"]).optional(),
          q: z.string().trim().max(120).optional(),
          take: z.number().int().min(1).max(100).default(60),
        })
        .default({ take: 60 }),
    )
    // search terms are unbounded keys, so only the q-less lists are cached
    .query(({ input }) =>
      input.q ? listPosts(input) : listPostsCached(input),
    ),

  listPage: baseProcedure
    .input(
      z.object({
        kind: z.enum(["NEWS", "REVIEW", "QNA", "GENERAL"]).optional(),
        q: z.string().trim().max(120).optional(),
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(60).default(12),
      }),
    )
    .query(({ input }) =>
      input.q ? listPostPage(input) : listPostPageCached(input),
    ),

  byAuthor: baseProcedure
    .input(
      z.object({
        username: z.string(),
        take: z.number().int().min(1).max(100).default(60),
      }),
    )
    .query(async ({ input }) => {
      const rows = await prisma.post.findMany({
        where: { author: { username: input.username } },
        orderBy: { createdAt: "desc" },
        take: input.take,
        select: postCardSelect,
      });
      return toPostCards(rows);
    }),

  byId: baseProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const post = await prisma.post.findUnique({
        where: { id: input.id },
        include: {
          author: {
            select: {
              id: true,
              username: true,
              avatar: true,
              role: true,
              ranks: true,
              _count: { select: { posts: true, comments: true } },
            },
          },
          _count: { select: { likes: true, comments: true } },
          stars: { select: { value: true, userId: true } },
          likes: ctx.user
            ? { where: { userId: ctx.user.id }, select: { id: true } }
            : false,
        },
      });
      if (!post) throw new TRPCError({ code: "NOT_FOUND" });

      const { stars, likes, ...rest } = post;
      return {
        ...rest,
        imageBlur: await getBlur(post.image),
        tags: post.tags as z.infer<typeof tagSchema>[],
        content: sanitizeRichText(post.content),
        likeCount: post._count.likes,
        liked: Array.isArray(likes) && likes.length > 0,
        starAverage: stars.length
          ? stars.reduce((a, s) => a + s.value, 0) / stars.length
          : 0,
        starCount: stars.length,
        myStar: ctx.user
          ? (stars.find((s) => s.userId === ctx.user?.id)?.value ?? 0)
          : 0,
      };
    }),

  create: authProcedure.input(postInput).mutation(async ({ ctx, input }) => {
    const post = await prisma.post.create({
      data: {
        ...input,
        content: sanitizeRichText(input.content),
        kind: kindOf(input.tags),
        authorId: ctx.user.id,
      },
    });
    bustPublicCache();
    return { id: post.id, username: ctx.user.username };
  }),

  update: authProcedure
    .input(postInput.extend({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      const existing = await prisma.post.findUnique({ where: { id } });
      if (!existing) throw new TRPCError({ code: "NOT_FOUND" });
      if (existing.authorId !== ctx.user.id && ctx.user.role !== "ADMIN") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      await prisma.post.update({
        where: { id },
        data: {
          ...data,
          content: sanitizeRichText(data.content),
          kind: kindOf(data.tags),
        },
      });
      bustPublicCache();
      return { ok: true };
    }),

  delete: authProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const existing = await prisma.post.findUnique({
        where: { id: input.id },
      });
      if (!existing) throw new TRPCError({ code: "NOT_FOUND" });
      if (existing.authorId !== ctx.user.id && ctx.user.role !== "ADMIN") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      await prisma.post.delete({ where: { id: input.id } });
      bustPublicCache();
      return { ok: true };
    }),

  toggleLike: authProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const data = { userId: ctx.user.id, postId: input.id };
      const { count } = await prisma.like.deleteMany({ where: data });
      if (count) return { liked: false };
      try {
        await prisma.like.create({ data });
      } catch (e) {
        // P2002: a parallel click already liked it. P2003: no such post.
        const code = (e as { code?: string }).code;
        if (code === "P2003") throw new TRPCError({ code: "NOT_FOUND" });
        if (code !== "P2002") throw e;
      }
      return { liked: true };
    }),

  rate: authProcedure
    .input(z.object({ id: z.string(), value: z.number().int().min(1).max(5) }))
    .mutation(async ({ ctx, input }) => {
      await prisma.star
        .upsert({
          where: { userId_postId: { userId: ctx.user.id, postId: input.id } },
          create: { userId: ctx.user.id, postId: input.id, value: input.value },
          update: { value: input.value },
        })
        .catch((e) => {
          if ((e as { code?: string }).code === "P2003")
            throw new TRPCError({ code: "NOT_FOUND" });
          throw e;
        });
      return { ok: true };
    }),

  topReviews: baseProcedure.query(() => topReviewsCached()),

  siteStats: baseProcedure.query(() => siteStatsCached()),

  adminStats: adminProcedure.query(async () => {
    const [posts, comments, likes, stars, users] = await Promise.all([
      prisma.post.count(),
      prisma.comment.count(),
      prisma.like.count(),
      prisma.star.count(),
      prisma.user.count(),
    ]);
    return { posts, comments, likes, stars, users };
  }),
});
