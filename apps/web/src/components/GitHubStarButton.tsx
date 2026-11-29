import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import type { Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import {
  fetchGitHubStarCount,
  formatGitHubStarCount,
  GITHUB_REPO_SLUG,
  GITHUB_REPO_URL,
  readCachedGitHubStars,
} from '../utils/githubRepo';

interface GitHubStarButtonProps {
  locale: Locale;
  variant?: 'desktop' | 'mobile';
  onClick?: () => void;
}

function GitHubMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill="currentColor"
      className={className}
    >
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

export function GitHubStarButton({
  locale,
  variant = 'desktop',
  onClick,
}: GitHubStarButtonProps) {
  const [starCount, setStarCount] = useState<number | null>(() => {
    try {
      return readCachedGitHubStars(typeof window !== 'undefined' ? window.localStorage : null)?.count ?? null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    let active = true;
    void fetchGitHubStarCount().then((count) => {
      if (active && count !== null) {
        setStarCount(count);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const formattedCount = formatGitHubStarCount(starCount);
  const tooltip = uiText(
    locale,
    `前往 GitHub 为 WebPoB 点亮 Star (${GITHUB_REPO_SLUG})`,
    `Star WebPoB on GitHub (${GITHUB_REPO_SLUG})`,
    `前往 GitHub 為 WebPoB 點亮 Star (${GITHUB_REPO_SLUG})`,
  );

  if (variant === 'mobile') {
    return (
      <a
        href={GITHUB_REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        onClick={onClick}
        title={tooltip}
        aria-label={tooltip}
        data-testid="github-star-button-mobile"
        className="group flex items-center justify-between gap-2 rounded-md px-3 py-2 bg-[#141927] hover:bg-[#1c2336] border border-[#2b334a] hover:border-amber-400/50 text-xs text-zinc-100 transition cursor-pointer"
      >
        <span className="flex items-center gap-2 min-w-0">
          <GitHubMark className="w-4 h-4 text-zinc-200 shrink-0" />
          <span className="truncate font-medium">
            {uiText(locale, '在 GitHub 上 Star 支持开源', 'Star WebPoB on GitHub', '在 GitHub 上 Star 支持開源')}
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-500/35 px-2 py-0.5 text-[11px] font-semibold text-amber-200 shrink-0">
          <Star className="w-3 h-3 text-amber-400 fill-amber-400/30 group-hover:fill-amber-400 transition" />
          <span>Star</span>
          {formattedCount !== null && (
            <span className="border-l border-amber-400/30 pl-1.5 font-mono text-[11px] text-amber-100">
              {formattedCount}
            </span>
          )}
        </span>
      </a>
    );
  }

  return (
    <a
      href={GITHUB_REPO_URL}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onClick}
      title={tooltip}
      aria-label={tooltip}
      data-testid="github-star-button"
      className="group inline-flex items-center rounded bg-[#141824] hover:bg-[#1d2334] border border-[#2c344b] hover:border-amber-400/50 text-xs text-zinc-200 hover:text-white transition cursor-pointer shrink-0 overflow-hidden"
    >
      <span className="inline-flex items-center gap-1.5 px-2 py-1">
        <GitHubMark className="w-3.5 h-3.5 text-zinc-200 group-hover:text-white transition shrink-0" />
        <Star className="w-3 h-3 text-amber-400 group-hover:fill-amber-400 transition shrink-0" />
        <span className="hidden xl:inline font-semibold tracking-tight">Star</span>
      </span>
      {formattedCount !== null && (
        <span
          data-testid="github-star-count"
          className="px-1.5 py-1 border-l border-[#2c344b] group-hover:border-amber-400/40 bg-[#0d1018] font-mono text-[11px] text-amber-200/95 leading-none"
        >
          {formattedCount}
        </span>
      )}
    </a>
  );
}
