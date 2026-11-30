import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import {
  ChevronRight, FileText, Images, Inbox, Link2, MessageCircle, MessageSquareText, MessagesSquare,
  Music, PenLine, Plus, Rocket, Sparkles, type LucideIcon,
} from 'lucide-react';
import { db } from '../../lib/db';
import { siteConfig } from '../../siteConfig';
import { getMonthlyAiUsage, type MonthlyAiUsage } from '../../lib/ai/budget';
import { isAiConfigured } from '../../lib/ai/deepseek';
import { axisTicks, chartStart, countByMonth, formatRelative, initialOf, type MonthBucket } from '../../lib/admin/dashboard';

export const dynamic = 'force-dynamic';

const STAT_KEYS = [
  'post_count', 'published_post_count', 'draft_post_count', 'moment_count', 'recent_moment_count',
  'comment_count', 'user_count', 'pending_message_count', 'project_count', 'friend_count', 'album_count', 'song_count',
] as const;

type Stats = Record<typeof STAT_KEYS[number], number>;

interface Tile {
  key: keyof Stats;
  label: string;
  icon: LucideIcon;
  hint: (stats: Stats) => ReactNode;
}

const KPI_TILES: Tile[] = [
  { key: 'post_count', label: '文章总数', icon: FileText, hint: (s) => `已发布 ${s.published_post_count} · 草稿 ${s.draft_post_count}` },
  { key: 'moment_count', label: '说说', icon: MessageCircle, hint: (s) => `近 30 天新增 ${s.recent_moment_count} 条` },
  { key: 'comment_count', label: '评论', icon: MessagesSquare, hint: (s) => `注册用户 ${s.user_count} 人` },
  {
    key: 'pending_message_count',
    label: '留言待审',
    icon: MessageSquareText,
    hint: (s) => (s.pending_message_count > 0 ? <Link href="/admin/messages">去审核 →</Link> : '没有待审核的留言'),
  },
];

const SHORTCUTS: Array<{ key: keyof Stats; label: string; unit: string; href: string; icon: LucideIcon }> = [
  { key: 'project_count', label: '项目', unit: '个', href: '/admin/projects', icon: Rocket },
  { key: 'album_count', label: '相册', unit: '个', href: '/admin/albums', icon: Images },
  { key: 'song_count', label: '歌曲', unit: '首', href: '/admin/songs', icon: Music },
  { key: 'friend_count', label: '友链总数', unit: '个', href: '/admin/friends', icon: Link2 },
];

async function getStats(): Promise<Stats> {
  const recentCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  try {
    const result = await db.execute({
      sql: `
        SELECT
          (SELECT COUNT(*) FROM posts WHERE deleted_at IS NULL) AS post_count,
          (SELECT COUNT(*) FROM posts WHERE status = 'published' AND deleted_at IS NULL) AS published_post_count,
          (SELECT COUNT(*) FROM posts WHERE status = 'draft' AND deleted_at IS NULL) AS draft_post_count,
          (SELECT COUNT(*) FROM moments WHERE deleted_at IS NULL) AS moment_count,
          (SELECT COUNT(*) FROM moments WHERE deleted_at IS NULL AND COALESCE(published_at, created_at) >= ?) AS recent_moment_count,
          (SELECT COUNT(*) FROM post_comments WHERE status = 'visible' AND deleted_at IS NULL) AS comment_count,
          (SELECT COUNT(*) FROM public_users WHERE deleted_at IS NULL) AS user_count,
          (SELECT COUNT(*) FROM projects WHERE deleted_at IS NULL) AS project_count,
          (SELECT COUNT(*) FROM friends WHERE deleted_at IS NULL) AS friend_count,
          (SELECT COUNT(*) FROM messages WHERE status = 'pending' AND deleted_at IS NULL) AS pending_message_count,
          (SELECT COUNT(*) FROM albums WHERE deleted_at IS NULL) AS album_count,
          (SELECT COUNT(*) FROM songs WHERE deleted_at IS NULL) AS song_count
      `,
      args: [recentCutoff],
    });
    const row = result.rows[0] as Record<string, unknown> | undefined;
    return Object.fromEntries(STAT_KEYS.map((key) => [key, Number(row?.[key] ?? 0)])) as Stats;
  } catch {
    return Object.fromEntries(STAT_KEYS.map((key) => [key, 0])) as Stats;
  }
}

interface RecentPost { id: string; title: string; status: string; updated_at: string }
interface Interaction { kind: 'comment' | 'message'; id: string; author: string; content: string; status: string; created_at: string; target: string | null }

interface Activity {
  recentPosts: RecentPost[];
  interactions: Interaction[];
  months: MonthBucket[];
}

/** Everything below the stat tiles, in one database round trip. */
async function getActivity(now: Date): Promise<Activity> {
  // A day early, so dates stored without a time zone still land in the first month.
  const since = new Date(chartStart(now).getTime() - 24 * 60 * 60 * 1000).toISOString();
  try {
    const [posts, interactions, published] = await db.batch([
      `SELECT id, title, status, updated_at FROM posts WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 5`,
      // Visitors only: the owner's own replies aren't news on the dashboard.
      `SELECT kind, id, author, content, status, created_at, target FROM (
         SELECT 'comment' AS kind, c.id AS id, COALESCE(u.username, '访客') AS author, c.content AS content,
                c.status AS status, c.created_at AS created_at, p.title AS target
         FROM post_comments c
         LEFT JOIN public_users u ON u.id = c.public_user_id
         LEFT JOIN posts p ON p.id = c.post_id
         WHERE c.deleted_at IS NULL AND c.admin_user_id IS NULL AND c.status != 'deleted'
         UNION ALL
         SELECT 'message', m.id, m.author, m.content, m.status, m.created_at, NULL
         FROM messages m WHERE m.deleted_at IS NULL
       ) ORDER BY created_at DESC LIMIT 5`,
      { sql: `SELECT published_at FROM posts WHERE status = 'published' AND deleted_at IS NULL AND published_at >= ?`, args: [since] },
    ], 'read');
    return {
      recentPosts: posts.rows as unknown as RecentPost[],
      interactions: interactions.rows as unknown as Interaction[],
      months: countByMonth(published.rows.map((row) => row.published_at as string | null), now),
    };
  } catch (error) {
    console.error('Failed to load dashboard activity', error);
    return { recentPosts: [], interactions: [], months: countByMonth([], now) };
  }
}

async function getAiUsage(): Promise<MonthlyAiUsage | null> {
  try {
    return await getMonthlyAiUsage();
  } catch (error) {
    console.error('Failed to load AI usage', error);
    return null;
  }
}

function formatUsd(value: number) {
  return `$${value.toFixed(value < 1 ? 4 : 2)}`;
}

function CardHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="admin-card-header">
      <div>
        <h4>{title}</h4>
        {description && <p>{description}</p>}
      </div>
      {action}
    </div>
  );
}

function PublishChart({ months }: { months: MonthBucket[] }) {
  const total = months.reduce((sum, month) => sum + month.count, 0);
  const max = Math.max(...months.map((month) => month.count));
  const ticks = axisTicks(max);
  const top = ticks[ticks.length - 1];
  const last = months.length - 1;
  const peak = max > 0 ? months.map((month) => month.count).lastIndexOf(max) : -1;
  const percent = (value: number) => `${(value / top) * 100}%`;

  return (
    <div className="admin-card dashboard-span-4">
      <CardHeader title="近 12 个月发布的文章" description={`共 ${total} 篇 · 本月 ${months[last].count} 篇`} />
      <div className="admin-chart" aria-hidden="true">
        <div className="admin-chart-axis">
          {ticks.map((tick) => <span key={tick} className="admin-chart-tick" style={{ bottom: percent(tick) }}>{tick}</span>)}
        </div>
        <div className="admin-chart-plot">
          {ticks.map((tick) => (
            <div key={tick} className={`admin-chart-gridline ${tick === 0 ? 'admin-chart-baseline' : ''}`} style={{ bottom: percent(tick) }} />
          ))}
          {months.map((month, index) => {
            const classes = [
              'admin-chart-col',
              // Label the latest month and the peak; the tooltip and the table carry the rest.
              month.count > 0 && (index === last || index === peak) ? 'labelled' : '',
              index < 2 ? 'tip-start' : index > last - 2 ? 'tip-end' : '',
              (last - index) % 2 === 1 ? 'minor' : '',
            ].filter(Boolean).join(' ');
            return (
              <div key={month.key} className={classes} style={{ '--bar-height': percent(month.count) } as CSSProperties}>
                <div className="admin-chart-bar" />
                <span className="admin-chart-value">{month.count}</span>
                <span className="admin-chart-tip"><strong>{month.count} 篇</strong>{month.fullLabel}</span>
                <span className="admin-chart-label">{month.label}</span>
              </div>
            );
          })}
          {total === 0 && <div className="admin-chart-empty">最近 12 个月还没有发布文章</div>}
        </div>
      </div>
      <details className="admin-chart-data">
        <summary><ChevronRight aria-hidden="true" />查看每月数据</summary>
        <div className="admin-table-wrapper">
          <table className="admin-table">
            <thead><tr><th>月份</th><th style={{ textAlign: 'right' }}>发布文章</th></tr></thead>
            <tbody>
              {[...months].reverse().map((month) => (
                <tr key={month.key}><td>{month.fullLabel}</td><td style={{ textAlign: 'right' }}>{month.count} 篇</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function RecentInteractions({ items, now }: { items: Interaction[]; now: Date }) {
  return (
    <div className="admin-card dashboard-span-3">
      <CardHeader title="最近互动" description="访客的评论和留言" />
      {items.length === 0 ? (
        <div className="admin-empty"><Inbox className="icon" aria-hidden="true" /><p>还没有访客互动</p></div>
      ) : (
        <div className="admin-list">
          {items.map((item) => (
            <Link key={`${item.kind}-${item.id}`} href={item.kind === 'comment' ? '/admin/comments' : '/admin/messages'} className="admin-list-row">
              <span className="admin-list-icon" aria-hidden="true">{initialOf(item.author)}</span>
              <span className="admin-list-main">
                <span className="admin-list-title">
                  {item.author}
                  <span className="admin-list-sub" style={{ marginLeft: 8 }}>
                    {item.kind === 'comment' ? `评论了《${item.target ?? '已删除的文章'}》` : '在留言墙留言'}
                  </span>
                </span>
                <span className="admin-list-sub admin-list-snippet">{item.content}</span>
              </span>
              <span className="admin-list-side">
                {item.kind === 'message' && item.status === 'pending' && <span className="admin-badge badge-warning">待审核</span>}
                <span className="admin-list-sub">{formatRelative(item.created_at, now)}</span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function RecentPosts({ posts, now }: { posts: RecentPost[]; now: Date }) {
  return (
    <div className="admin-card dashboard-span-4">
      <CardHeader
        title="最近编辑的文章"
        description="接着上次的地方继续写"
        action={<Link href="/admin/posts" className="admin-btn admin-btn-default admin-btn-sm">全部文章</Link>}
      />
      {posts.length === 0 ? (
        <div className="admin-empty"><Inbox className="icon" aria-hidden="true" /><p>还没有文章，<Link href="/admin/posts/new" className="admin-btn-text">写第一篇</Link></p></div>
      ) : (
        <div className="admin-list">
          {posts.map((post) => (
            <Link key={post.id} href={`/admin/posts/${post.id}/edit`} className="admin-list-row">
              <span className="admin-list-icon" aria-hidden="true"><FileText /></span>
              <span className="admin-list-main">
                <span className="admin-list-title">{post.title || '（无标题）'}</span>
                <span className="admin-list-sub">{formatRelative(post.updated_at, now)}更新</span>
              </span>
              <span className="admin-list-side">
                <span className={`admin-badge ${post.status === 'published' ? 'badge-success' : 'badge-warning'}`}>
                  {post.status === 'published' ? '已发布' : '草稿'}
                </span>
                <ChevronRight className="admin-list-chevron" aria-hidden="true" />
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function AiUsageCard({ usage, configured }: { usage: MonthlyAiUsage | null; configured: boolean }) {
  const percent = usage ? Math.min(100, (usage.visitor.costUsd / usage.budgetUsd) * 100) : 0;
  const level = percent >= 100 ? 'danger' : percent >= 80 ? 'warning' : '';

  return (
    <div className="admin-card dashboard-span-3">
      <CardHeader
        title="AI 用量（本月）"
        description="按 DeepSeek 官方价格估算，以 DeepSeek 后台为准"
        action={<Sparkles className="admin-card-icon" aria-hidden="true" />}
      />
      {!configured ? (
        <p className="admin-list-sub">还没有配置 DEEPSEEK_API_KEY 环境变量，AI 功能未启用。</p>
      ) : !usage ? (
        <p className="admin-list-sub">用量数据暂时读取失败。</p>
      ) : (
        <div className="admin-usage">
          <div>
            <div className="admin-usage-row">
              <span>访客聊天 · {usage.visitor.calls} 次</span>
              <strong>{formatUsd(usage.visitor.costUsd)} <span>/ ${usage.budgetUsd}</span></strong>
            </div>
            <div className={`admin-progress ${level}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} aria-label="访客聊天额度已用">
              <div style={{ width: `${percent}%` }} />
            </div>
            <p className="admin-list-sub" style={{ marginTop: 8 }}>
              {usage.exhausted ? '本月额度已用完，煤球暂停聊天，下个月自动恢复。' : `额度已用 ${percent.toFixed(1)}%，用完后煤球会暂停聊天。`}
            </p>
          </div>
          <div className="admin-usage-divider" />
          <div className="admin-usage-row">
            <span>后台写作辅助 · {usage.admin.calls} 次</span>
            <strong>{formatUsd(usage.admin.costUsd)}</strong>
          </div>
          <p className="admin-list-sub">摘要、起草、校对和照片配文，不计入访客额度。</p>
        </div>
      )}
    </div>
  );
}

export default async function AdminDashboard() {
  const now = new Date();
  const configured = isAiConfigured();
  const [stats, activity, aiUsage] = await Promise.all([getStats(), getActivity(now), configured ? getAiUsage() : null]);

  return (
    <div>
      <div className="admin-page-header admin-page-header-row">
        <div>
          <h1>仪表盘</h1>
          <p>欢迎回来，{siteConfig.authorName}。今天想写点什么？</p>
        </div>
        <div className="admin-page-actions">
          <Link href="/admin/moments/new" className="admin-btn admin-btn-default"><Plus aria-hidden="true" />发说说</Link>
          <Link href="/admin/posts/new" className="admin-btn admin-btn-primary"><PenLine aria-hidden="true" />写文章</Link>
        </div>
      </div>

      <div className="stats-grid">
        {KPI_TILES.map((tile) => {
          const Icon = tile.icon;
          return (
            <div key={tile.key} className="stats-card">
              <div className="stats-card-head">
                <span className="stats-label">{tile.label}</span>
                <Icon aria-hidden="true" />
              </div>
              <div className="stats-value">{stats[tile.key]}</div>
              <div className="stats-hint">{tile.hint(stats)}</div>
            </div>
          );
        })}
      </div>

      <div className="dashboard-grid">
        <PublishChart months={activity.months} />
        <RecentInteractions items={activity.interactions} now={now} />
        <RecentPosts posts={activity.recentPosts} now={now} />
        <AiUsageCard usage={aiUsage} configured={configured} />
      </div>

      <div className="admin-actions-grid">
        {SHORTCUTS.map((item) => {
          const Icon = item.icon;
          return (
            <Link key={item.key} href={item.href} className="admin-action-card">
              <span className="admin-list-icon" aria-hidden="true"><Icon /></span>
              <span className="label">{item.label}<span>{stats[item.key]} {item.unit}</span></span>
              <ChevronRight aria-hidden="true" />
            </Link>
          );
        })}
      </div>
    </div>
  );
}
