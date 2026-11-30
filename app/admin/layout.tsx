"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ChevronRight, ChevronsUpDown, ExternalLink, FileText, FolderOpen, Images, LayoutDashboard, Link2,
  LogOut, MessageCircle, MessageSquareText, MessagesSquare, Moon, Music, PanelLeft, PenLine, Plus,
  Rocket, Search, Sun, Tags, Users, type LucideIcon,
} from 'lucide-react';
import { siteConfig } from '../../siteConfig';
import { useTheme } from '../../components/ThemeProvider';
import CommandMenu, { type CommandItem } from './components/CommandMenu';
import { adminCommentsUrl, adminUsersUrl, prefetchAdminJson, readUsersPageSize, watchAdminWrites } from './components/adminData';
import './admin.css';

interface NavItem {
  name: string;
  href: string;
  icon: LucideIcon;
  keywords?: string;
}

const NAV_SECTIONS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: '概览',
    items: [
      { name: '仪表盘', href: '/admin', icon: LayoutDashboard, keywords: 'dashboard home' },
    ],
  },
  {
    title: '内容',
    items: [
      { name: '文章管理', href: '/admin/posts', icon: FileText, keywords: 'posts wenzhang' },
      { name: '分类管理', href: '/admin/categories', icon: FolderOpen, keywords: 'categories fenlei' },
      { name: '标签管理', href: '/admin/tags', icon: Tags, keywords: 'tags biaoqian' },
      { name: '说说管理', href: '/admin/moments', icon: MessageCircle, keywords: 'moments shuoshuo' },
      { name: '项目管理', href: '/admin/projects', icon: Rocket, keywords: 'projects xiangmu' },
    ],
  },
  {
    title: '互动',
    items: [
      { name: '评论管理', href: '/admin/comments', icon: MessagesSquare, keywords: 'comments pinglun' },
      { name: '留言审核', href: '/admin/messages', icon: MessageSquareText, keywords: 'messages liuyan' },
      { name: '用户管理', href: '/admin/users', icon: Users, keywords: 'users yonghu' },
      { name: '友链管理', href: '/admin/friends', icon: Link2, keywords: 'friends youlian' },
    ],
  },
  {
    title: '媒体',
    items: [
      { name: '相册管理', href: '/admin/albums', icon: Images, keywords: 'albums photos xiangce' },
      { name: '歌曲管理', href: '/admin/songs', icon: Music, keywords: 'songs music gequ' },
    ],
  },
];

const NAV_ITEMS = NAV_SECTIONS.flatMap((section) => section.items);

const COMMAND_ITEMS: CommandItem[] = [
  { name: '写文章', href: '/admin/posts/new', icon: PenLine, group: '快捷操作', keywords: 'new post xie' },
  { name: '发说说', href: '/admin/moments/new', icon: Plus, group: '快捷操作', keywords: 'new moment' },
  { name: '新建相册', href: '/admin/albums/new', icon: Plus, group: '快捷操作', keywords: 'new album' },
  { name: '新建项目', href: '/admin/projects/new', icon: Plus, group: '快捷操作', keywords: 'new project' },
  { name: '添加友链', href: '/admin/friends/new', icon: Plus, group: '快捷操作', keywords: 'new friend' },
  ...NAV_ITEMS.map((item) => ({ ...item, group: '页面' })),
  { name: '查看网站', href: '/', icon: ExternalLink, group: '其他', keywords: 'site blog', external: true },
];

/** Labels for the last part of a path below a section, e.g. /admin/posts/1/edit. */
const SUB_PAGES: Record<string, string> = { new: '新建', edit: '编辑', photos: '照片' };

const COLLAPSED_KEY = 'admin-sidebar-collapsed';

/** Starts the first request of a list page while its link is hovered or focused. */
function prefetchListData(href: string) {
  if (href === '/admin') return; // the dashboard renders on the server
  if (href === '/admin/comments') return prefetchAdminJson(adminCommentsUrl({ page: 1 }));
  if (href === '/admin/users') return prefetchAdminJson(adminUsersUrl({ page: 1, pageSize: readUsersPageSize() }));
  prefetchAdminJson(`/api${href}`);
}

function useBreadcrumb(pathname: string) {
  const section = NAV_ITEMS
    .filter((item) => item.href === '/admin' ? pathname === '/admin' : pathname.startsWith(item.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
  const sub = section && pathname !== section.href ? SUB_PAGES[pathname.split('/').pop() ?? ''] : undefined;
  return { section, sub };
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { isDark, toggleTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Lists kept by adminData go stale on any write to the admin API, wherever it is made.
  useEffect(() => watchAdminWrites(), []);

  // The sidebar state is remembered per browser; restore it without animating.
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(COLLAPSED_KEY) === '1');
    } catch {}
    const frame = requestAnimationFrame(() => setRestoring(false));
    return () => cancelAnimationFrame(frame);
  }, []);

  // The header gets a hairline once the page scrolls under it.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey)) return;
      // Inside the Markdown editor, Ctrl/Cmd + K inserts a link.
      if (event.target instanceof Element && event.target.closest('.vditor')) return;
      event.preventDefault();
      setCommandOpen((open) => !open);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // The user menu closes on outside clicks and Esc; listeners exist only while it is open.
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    setMobileOpen(false);
    setMenuOpen(false);
  }, [pathname]);

  const toggleSidebar = useCallback(() => {
    if (window.matchMedia('(max-width: 767px)').matches) {
      setMobileOpen((open) => !open);
      return;
    }
    setCollapsed((current) => {
      try { localStorage.setItem(COLLAPSED_KEY, current ? '0' : '1'); } catch {}
      return !current;
    });
  }, []);

  const closeCommand = useCallback(() => setCommandOpen(false), []);
  const { section, sub } = useBreadcrumb(pathname);

  if (pathname === '/admin/login') {
    return <>{children}</>;
  }

  const handleLogout = async () => {
    await fetch('/api/admin/logout', { method: 'POST' });
    router.push('/admin/login');
  };

  const isActive = (href: string) => (href === '/admin' ? pathname === '/admin' : pathname.startsWith(href));
  const SectionIcon = section?.icon;

  return (
    <div className={`admin-root admin-layout ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''} ${restoring ? 'no-transition' : ''}`}>
      {mobileOpen && <div className="admin-mobile-overlay" onClick={() => setMobileOpen(false)} />}

      <aside className="admin-sidebar" aria-label="后台导航">
        <Link href="/admin" className="sidebar-brand" title={collapsed ? `${siteConfig.navTitle} 后台` : undefined}>
          <img src={siteConfig.avatarUrl} alt="" />
          <span className="sidebar-brand-text">
            <strong>{siteConfig.title}</strong>
            <span>博客后台</span>
          </span>
        </Link>

        <nav className="sidebar-nav">
          {NAV_SECTIONS.map((navSection) => (
            <div key={navSection.title} className="sidebar-group">
              <div className="sidebar-section-title">{navSection.title}</div>
              {navSection.items.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`sidebar-item ${isActive(item.href) ? 'active' : ''}`}
                    aria-current={isActive(item.href) ? 'page' : undefined}
                    title={collapsed ? item.name : undefined}
                    onMouseEnter={() => prefetchListData(item.href)}
                    onFocus={() => prefetchListData(item.href)}
                  >
                    <Icon aria-hidden="true" />
                    <span className="sidebar-item-label">{item.name}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer" ref={menuRef}>
          {menuOpen && (
            <div className="admin-menu" role="menu">
              <div className="admin-menu-label">已登录为 {siteConfig.authorName}</div>
              <div className="admin-menu-separator" />
              <a href="/" target="_blank" rel="noopener" className="admin-menu-item" role="menuitem">
                <ExternalLink aria-hidden="true" /> 查看网站
              </a>
              <button type="button" className="admin-menu-item" role="menuitem" onClick={toggleTheme}>
                {isDark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />} {isDark ? '浅色模式' : '深色模式'}
              </button>
              <div className="admin-menu-separator" />
              <button type="button" className="admin-menu-item danger" role="menuitem" onClick={handleLogout}>
                <LogOut aria-hidden="true" /> 退出登录
              </button>
            </div>
          )}
          <button
            type="button"
            className="sidebar-user-button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
            title={collapsed ? siteConfig.authorName : undefined}
          >
            <img src={siteConfig.avatarUrl} alt="" />
            <span className="sidebar-user-meta">
              <strong>{siteConfig.authorName}</strong>
              <span>管理员</span>
            </span>
            <ChevronsUpDown aria-hidden="true" />
          </button>
        </div>
      </aside>

      <div className="admin-main-area">
        <header className={`admin-header ${scrolled ? 'scrolled' : ''}`}>
          <div className="header-left">
            <button
              type="button"
              className="header-btn outlined"
              onClick={toggleSidebar}
              aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
              title="切换侧边栏"
            >
              <PanelLeft aria-hidden="true" />
            </button>
            <div className="header-separator" aria-hidden="true" />
            <nav className="admin-breadcrumb" aria-label="当前位置">
              {SectionIcon && <SectionIcon aria-hidden="true" />}
              {sub && section ? (
                <>
                  <Link href={section.href}>{section.name}</Link>
                  <ChevronRight aria-hidden="true" />
                  <span aria-current="page">{sub}</span>
                </>
              ) : (
                <span aria-current="page">{section?.name ?? '仪表盘'}</span>
              )}
            </nav>
          </div>

          <div className="header-right">
            <button type="button" className="header-search" onClick={() => setCommandOpen(true)} aria-label="搜索页面（Ctrl/Cmd + K）">
              <Search aria-hidden="true" />
              <span>搜索…</span>
              <kbd className="admin-kbd">⌘K</kbd>
            </button>
            <button type="button" className="header-btn" onClick={toggleTheme} aria-label={isDark ? '切换到浅色模式' : '切换到深色模式'} title={isDark ? '浅色模式' : '深色模式'}>
              {isDark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
            </button>
            <a href="/" target="_blank" rel="noopener" className="header-btn" aria-label="查看网站" title="查看网站">
              <ExternalLink aria-hidden="true" />
            </a>
          </div>
        </header>

        <main className="admin-main">
          {children}
        </main>
      </div>

      <CommandMenu open={commandOpen} onClose={closeCommand} items={COMMAND_ITEMS} />
    </div>
  );
}
