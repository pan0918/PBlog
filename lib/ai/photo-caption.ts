import sharp from 'sharp';
import { z } from 'zod';
import type { AiMessage, AiRequest } from './deepseek';
import { MAX_SOURCE_BYTES, readResponseBytes } from '../images/photo-derivatives';

/** DeepSeek scales images to about 1300px anyway; 1024px keeps the upload small. */
const CAPTION_IMAGE_SIZE = 1024;
const FETCH_TIMEOUT_MS = 20_000;
const MAX_TITLE_LENGTH = 20;
const MAX_DESCRIPTION_LENGTH = 60;

const CAPTION_PROMPT = `你在帮一位博主给自己相册里的照片写标题和描述，它们会显示在博客的照片墙上。

要求：
- 用博主本人的口吻，像随手记下的一句话：平实、具体，写照片里真实看得到的东西，可以带一点当时的感觉，但不要煽情。
- 不要用"定格""岁月""治愈""美好时光""静谧""诗意""温柔"这类套话。
- 不要编造照片里看不出来、相册信息里也没有的地名、人名、日期和事情。
- title：2～12 个字。description：一句话，10～40 个字，不要重复标题。
- 不要用引号、感叹号和 emoji。

只输出一个 JSON 对象：{"title": "...", "description": "..."}`;

export interface AlbumContext {
  title: string;
  description: string | null;
  location: string | null;
}

export function buildCaptionMessages(imageDataUrl: string, album: AlbumContext): AiMessage[] {
  const info = [
    `相册：${album.title}`,
    album.description ? `相册简介：${album.description}` : '',
    album.location ? `地点：${album.location}` : '',
  ].filter(Boolean).join('\n');
  return [
    { role: 'system', content: CAPTION_PROMPT },
    {
      role: 'user',
      content: [
        { type: 'text', text: info },
        { type: 'image_url', image_url: { url: imageDataUrl } },
      ],
    },
  ];
}

const captionSchema = z.object({ title: z.string(), description: z.string() });

const tidy = (value: string, max: number) => value.trim().replace(/^["“「]+|["”」]+$/g, '').replace(/[!！]+$/, '').slice(0, max);

export function parseCaption(raw: string): { title: string; description: string } | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = captionSchema.safeParse(json);
  if (!parsed.success) return null;
  const title = tidy(parsed.data.title, MAX_TITLE_LENGTH);
  const description = tidy(parsed.data.description, MAX_DESCRIPTION_LENGTH);
  return title || description ? { title, description } : null;
}

/** Downloads a photo and returns it as a small WebP data URL for the model. */
export async function loadCaptionImage(url: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('图片地址只支持 HTTP 或 HTTPS');
  const response = await fetchImpl(parsed, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    // Image transforms pick the format from Accept; DeepSeek can't read AVIF.
    headers: { Accept: 'image/webp,image/jpeg,image/png;q=0.9,*/*;q=0.5' },
  });
  if (!response.ok) throw new Error(`图片下载失败（HTTP ${response.status}）`);
  const source = await readResponseBytes(response, MAX_SOURCE_BYTES);
  const image = await sharp(source, { animated: false })
    .rotate()
    .resize({ width: CAPTION_IMAGE_SIZE, height: CAPTION_IMAGE_SIZE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
  return `data:image/webp;base64,${image.toString('base64')}`;
}

type Complete = (request: AiRequest) => Promise<string>;

export async function captionPhoto(imageDataUrl: string, album: AlbumContext, complete: Complete) {
  const raw = await complete({
    feature: 'admin-photo-caption',
    messages: buildCaptionMessages(imageDataUrl, album),
    maxTokens: 150,
    json: true,
  });
  return parseCaption(raw);
}
