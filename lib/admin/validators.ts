import { z } from 'zod';
import { SORTABLE_TABLES } from '../db/sort-order';

// Update schemas are built from fields without defaults: zod 4 fills a
// default in even inside .partial(), so an edit that left out `status` would
// otherwise publish a draft (or unpublish a post).

// --- Auth ---
export const loginSchema = z.object({
  username: z.string().min(1, '用户名不能为空').max(50),
  password: z.string().min(1, '密码不能为空').max(100),
});

// --- Posts ---
const postFields = z.object({
  title: z.string().min(1, '标题不能为空').max(200),
  slug: z.string().min(1, 'slug 不能为空').max(200),
  summary: z.string().max(500).optional().nullable(),
  content: z.string().min(1, '内容不能为空'),
  cover_url: z.string().url('封面 URL 格式不正确').optional().nullable().or(z.literal('')),
  category_id: z.string().uuid().optional().nullable(),
  tag_ids: z.array(z.string().uuid()).optional(),
  status: z.enum(['draft', 'published']),
  is_pinned: z.number().int().min(0).max(1),
  published_at: z.string().optional().nullable(),
});

export const createPostSchema = postFields.extend({
  status: postFields.shape.status.default('draft'),
  is_pinned: postFields.shape.is_pinned.default(0),
});

export const updatePostSchema = postFields.partial();

export const aiPostMetaSchema = z.object({
  title: z.string().max(200).default(''),
  content: z.string().trim().min(1, '正文为空，先写点内容再生成'),
});

export const aiDraftSchema = z.object({
  material: z.string().trim().min(1, '先贴一些素材再生成').max(20_000, '素材太长了，最多 20000 字'),
  instruction: z.string().trim().max(300, '要求最多 300 字').default(''),
  title: z.string().trim().max(200).default(''),
});

export const aiProofreadSchema = z.object({
  content: z.string().trim().min(1, '正文为空，没有可以校对的内容'),
});

export const aiPhotoCaptionSchema = z.object({
  photoId: z.string().uuid('照片 ID 不正确'),
});

// --- Categories ---
// Sortable content has no sort_order field: numbers are assigned on create
// and changed through /api/admin/sort-order.
export const createCategorySchema = z.object({
  name: z.string().min(1, '名称不能为空').max(50),
  slug: z.string().min(1, 'slug 不能为空').max(50),
  description: z.string().max(200).optional().nullable(),
});

export const updateCategorySchema = createCategorySchema.partial();

// --- Tags ---
export const createTagSchema = z.object({
  name: z.string().min(1, '名称不能为空').max(50),
  slug: z.string().min(1, 'slug 不能为空').max(50),
});

export const updateTagSchema = createTagSchema.partial();

// --- Moments ---
const momentFields = z.object({
  content: z.string().min(1, '内容不能为空'),
  mood: z.string().max(20).optional().nullable(),
  weather: z.string().max(20).optional().nullable(),
  location: z.string().max(100).optional().nullable(),
  status: z.enum(['draft', 'published']),
  published_at: z.string().optional().nullable(),
});

export const createMomentSchema = momentFields.extend({ status: momentFields.shape.status.default('published') });

export const updateMomentSchema = momentFields.partial();

// --- Projects ---
const projectFields = z.object({
  title: z.string().min(1, '名称不能为空').max(100),
  slug: z.string().min(1, 'slug 不能为空').max(100),
  description: z.string().max(500).optional().nullable(),
  content: z.string().optional().nullable(),
  project_url: z.string().url().optional().nullable().or(z.literal('')),
  github_url: z.string().url().optional().nullable().or(z.literal('')),
  status: z.enum(['draft', 'published']),
  started_at: z.string().optional().nullable(),
  ended_at: z.string().optional().nullable(),
});

export const createProjectSchema = projectFields.extend({ status: projectFields.shape.status.default('published') });

export const updateProjectSchema = projectFields.partial();

// --- Friends ---
export const createFriendSchema = z.object({
  name: z.string().min(1, '名称不能为空').max(50),
  url: z.string().url('URL 格式不正确'),
  avatar_url: z.string().url().optional().nullable().or(z.literal('')),
  description: z.string().max(200).optional().nullable(),
  site_title: z.string().max(100).optional().nullable(),
});

export const updateFriendSchema = createFriendSchema.partial();

// --- Albums ---
const albumFields = z.object({
  title: z.string().min(1, '标题不能为空').max(100),
  slug: z.string().min(1, 'slug 不能为空').max(100),
  description: z.string().max(500).optional().nullable(),
  cover_url: z.string().url().optional().nullable().or(z.literal('')),
  location: z.string().max(100).optional().nullable(),
  status: z.enum(['draft', 'published']),
});

export const createAlbumSchema = albumFields.extend({ status: albumFields.shape.status.default('published') });

export const updateAlbumSchema = albumFields.partial();

// --- Photos ---
export const createPhotoSchema = z.object({
  title: z.string().max(100).optional().nullable(),
  description: z.string().max(200).optional().nullable(),
  image_url: z.string().url('图片 URL 格式不正确'),
  thumbnail_url: z.string().url().optional().nullable().or(z.literal('')),
  preview_url: z.string().url().optional().nullable().or(z.literal('')),
  width: z.number().int().positive().optional().nullable(),
  height: z.number().int().positive().optional().nullable(),
});

export const updatePhotoSchema = createPhotoSchema.partial();

// --- Songs ---
export const createSongSchema = z.object({
  title: z.string().min(1, '歌名不能为空').max(100),
  artist: z.string().min(1, '歌手不能为空').max(100),
  album: z.string().max(100).optional().nullable(),
  pic: z.string().url().optional().nullable().or(z.literal('')),
  url: z.string().url('音频 URL 格式不正确'),
  lrc: z.string().optional().nullable(),
});

export const updateSongSchema = createSongSchema.partial();

export const sortOrderMoveSchema = z.object({
  table: z.enum(SORTABLE_TABLES),
  id: z.string().min(1).max(100),
  position: z.number().int().min(1, '位置从 1 开始'),
});
