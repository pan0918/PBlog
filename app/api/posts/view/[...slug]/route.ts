import { NextRequest, NextResponse } from 'next/server';
import { incrementViewCount } from '@/lib/db/posts';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string[] }> }
) {
  try {
    const { slug: slugParts } = await params;
    const viewCount = await incrementViewCount(slugParts.join('/'));
    if (viewCount === null) {
      return NextResponse.json({ ok: false, message: 'Post not found' }, { status: 404 });
    }
    return NextResponse.json({ ok: true, viewCount });
  } catch {
    return NextResponse.json({ ok: false, message: 'Failed to update view count' }, { status: 500 });
  }
}
