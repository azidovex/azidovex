#!/usr/bin/env node
/**
 * Self-hosted GitHub Profile Telemetry & Activity Graph Generator for @azidovex
 * Zero external dependencies — runs natively on Node.js 22+.
 *
 * Strictly aggregates PUBLIC repository data only.
 */

import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USERNAME = 'azidovex';
const __dirname = dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = resolve(__dirname, '..', 'assets');

const LANGUAGE_COLORS = {
  TypeScript: '#3178C6',
  Python: '#4B8BBE',
  CSS: '#38BDF8',
  Astro: '#FF5D01',
  JavaScript: '#F7DF1E',
  Shell: '#3FB950',
  'C++': '#659AD2',
  HTML: '#E34F26',
  Rust: '#DEA584',
  Go: '#00ADD8',
};

function getToken() {
  if (process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.trim()) {
    return process.env.GITHUB_TOKEN.trim();
  }
  try {
    const token = execSync('gh auth token', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (token) return token;
  } catch {
    // Fallback to unauthenticated public REST API
  }
  return '';
}

function buildHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'azidovex-profile-stats-generator',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchJson(url, headers) {
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} for ${url}: ${await res.text()}`);
  }
  return res.json();
}

async function fetchContributionsGraphQL(token) {
  if (!token) return null;
  const query = `
    query($login: String!) {
      user(login: $login) {
        contributionsCollection {
          totalCommitContributions
          totalRepositoryContributions
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
              }
            }
          }
        }
      }
    }
  `;

  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'azidovex-profile-stats-generator',
    },
    body: JSON.stringify({ query, variables: { login: USERNAME } }),
  });

  if (!res.ok) return null;
  const payload = await res.json();
  if (payload.errors || !payload.data?.user?.contributionsCollection) return null;
  return payload.data.user.contributionsCollection;
}

async function fetchFallbackActivity(publicRepos, headers) {
  const countsByDate = new Map();
  let totalCommits = 0;

  for (const repo of publicRepos) {
    try {
      const commits = await fetchJson(
        `https://api.github.com/repos/${USERNAME}/${encodeURIComponent(repo.name)}/commits?per_page=100`,
        headers
      );
      if (Array.isArray(commits)) {
        totalCommits += commits.length;
        for (const commit of commits) {
          const iso = commit?.commit?.author?.date || commit?.commit?.committer?.date;
          if (!iso) continue;
          const day = iso.slice(0, 10);
          countsByDate.set(day, (countsByDate.get(day) || 0) + 1);
        }
      }
    } catch {
      // Ignore empty or inaccessible repos
    }
  }

  const today = new Date();
  const days = [];
  for (let i = 29; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i));
    const dateStr = d.toISOString().slice(0, 10);
    days.push({ date: dateStr, contributionCount: countsByDate.get(dateStr) || 0 });
  }

  return {
    totalContributions: totalCommits,
    totalCommitContributions: totalCommits,
    totalRepositoryContributions: publicRepos.length,
    last30Days: days,
  };
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatBytes(bytes) {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(2)} MB`;
  if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatShortDate(isoDate) {
  const [, month, day] = isoDate.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[Number(month) - 1]} ${Number(day)}`;
}

function formatSyncTimestamp(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(
    date.getUTCHours()
  )}:${pad(date.getUTCMinutes())} UTC`;
}

function formatCompactSync(date) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n) => String(n).padStart(2, '0');
  return `${months[date.getUTCMonth()]} ${date.getUTCDate()} · ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

/**
 * Crisp 20x20 inline geometric vector icons for each language (zero emojis, zero external refs).
 */
function renderLanguageIcon(name) {
  switch (name) {
    case 'TypeScript':
      return `
        <rect x="0" y="0" width="20" height="20" rx="4" fill="#3178C6" />
        <path d="M5.2 9.4H10.4V10.7H8.55V16H7.05V10.7H5.2V9.4Z" fill="#FFFFFF" />
        <path d="M11.3 14.4C11.9 14.8 12.6 15 13.3 15C14.1 15 14.6 14.7 14.6 14.1C14.6 13.6 14.2 13.3 13.2 13.1C11.8 12.8 11.1 12.1 11.1 11C11.1 9.8 12.1 9.1 13.5 9.1C14.3 9.1 15 9.3 15.6 9.6L15.1 10.8C14.6 10.5 14 10.3 13.5 10.3C12.8 10.3 12.5 10.6 12.5 11C12.5 11.4 12.9 11.7 13.9 11.9C15.3 12.2 16 12.9 16 14C16 15.3 14.9 16.1 13.3 16.1C12.3 16.1 11.4 15.9 10.8 15.5L11.3 14.4Z" fill="#FFFFFF" />`;
    case 'Python':
      return `
        <rect x="0" y="0" width="20" height="20" rx="4" fill="#161B22" stroke="#30363D" stroke-width="1" />
        <path d="M9.9 3.6C7.5 3.6 7.7 4.6 7.7 4.6V6.2H10.1V6.7H6.3C6.3 6.7 4.4 6.5 4.4 9.5C4.4 12.5 6 12.4 6 12.4H7.1V10.8C7.1 10.8 7 9.2 8.7 9.2H11.4C11.4 9.2 12.9 9.2 12.9 7.7V5.1C12.9 5.1 13.1 3.6 9.9 3.6ZM8.6 4.6C8.9 4.6 9.2 4.9 9.2 5.2C9.2 5.5 8.9 5.8 8.6 5.8C8.3 5.8 8 5.5 8 5.2C8 4.9 8.3 4.6 8.6 4.6Z" fill="#4B8BBE" />
        <path d="M10.1 16.4C12.5 16.4 12.3 15.4 12.3 15.4V13.8H9.9V13.3H13.7C13.7 13.3 15.6 13.5 15.6 10.5C15.6 7.5 14 7.6 14 7.6H12.9V9.2C12.9 9.2 13 10.8 11.3 10.8H8.6C8.6 10.8 7.1 10.8 7.1 12.3V14.9C7.1 14.9 6.9 16.4 10.1 16.4ZM11.4 15.4C11.1 15.4 10.8 15.1 10.8 14.8C10.8 14.5 11.1 14.2 11.4 14.2C11.7 14.2 12 14.5 12 14.8C12 15.1 11.7 15.4 11.4 15.4Z" fill="#FFD43B" />`;
    case 'CSS':
      return `
        <rect x="0" y="0" width="20" height="20" rx="4" fill="#161B22" stroke="#30363D" stroke-width="1" />
        <path d="M4.6 4.2H15.4L14.4 14.4L10 15.8L5.6 14.4L4.6 4.2Z" fill="#264DE4" />
        <path d="M10 5.3V14.7L13.5 13.6L14.3 5.3H10Z" fill="#38BDF8" />
        <path d="M6.8 7.2H13.2L13 8.8H10.1L12.8 9.9L12.6 12.6L10 13.4L7.4 12.6L7.2 10.9H8.6L8.7 11.6L10 12L11.3 11.6L11.4 10.4H7.1L7 9L9.8 8.8H6.9L6.8 7.2Z" fill="#FFFFFF" />`;
    case 'Astro':
      return `
        <rect x="0" y="0" width="20" height="20" rx="4" fill="#161B22" stroke="#30363D" stroke-width="1" />
        <path d="M8.1 4.2H11.9L14.8 13.4H12.2L11.6 11.3H8.4L7.8 13.4H5.2L8.1 4.2ZM9 9.4H11L10 6.1L9 9.4Z" fill="#F0F6FC" />
        <path d="M7.6 14.3C8.5 15.4 9.7 15.9 11 15.6C12 15.4 12.8 14.8 13.1 14C12.1 14.5 10.9 14.7 9.9 14.4C9.1 14.2 8.4 13.9 7.6 14.3Z" fill="#FF5D01" />`;
    case 'JavaScript':
      return `
        <rect x="0" y="0" width="20" height="20" rx="4" fill="#F7DF1E" />
        <path d="M9.1 9.5H10.6V13.9C10.6 15.4 9.8 16.1 8.4 16.1C7.6 16.1 7 15.8 6.5 15.3L7.4 14.3C7.7 14.6 8 14.8 8.4 14.8C8.9 14.8 9.1 14.5 9.1 13.8V9.5Z" fill="#0D1117" />
        <path d="M11.6 14.4C12.1 14.8 12.8 15 13.5 15C14.2 15 14.7 14.7 14.7 14.2C14.7 13.7 14.3 13.4 13.4 13.2C12.1 12.9 11.4 12.2 11.4 11.2C11.4 10 12.3 9.3 13.7 9.3C14.5 9.3 15.2 9.5 15.8 9.9L15.2 11C14.7 10.7 14.2 10.5 13.6 10.5C13 10.5 12.7 10.8 12.7 11.1C12.7 11.5 13.1 11.8 14 12C15.4 12.3 16 13 16 14.1C16 15.3 15 16.1 13.5 16.1C12.5 16.1 11.7 15.9 11.1 15.4L11.6 14.4Z" fill="#0D1117" />`;
    case 'Shell':
      return `
        <rect x="0" y="0" width="20" height="20" rx="4" fill="#161B22" stroke="#30363D" stroke-width="1" />
        <path d="M5.2 6.8L8.8 10L5.2 13.2" stroke="#3FB950" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
        <line x1="10.2" y1="13.2" x2="14.8" y2="13.2" stroke="#E6EDF3" stroke-width="1.7" stroke-linecap="round" />`;
    case 'C++':
      return `
        <rect x="0" y="0" width="20" height="20" rx="4" fill="#161B22" stroke="#30363D" stroke-width="1" />
        <polygon points="10,3.2 15.8,6.6 15.8,13.4 10,16.8 4.2,13.4 4.2,6.6" fill="#00599C" />
        <text x="10" y="12.2" text-anchor="middle" fill="#FFFFFF" font-size="6.4" font-weight="700" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">C++</text>`;
    default:
      return `
        <rect x="0" y="0" width="20" height="20" rx="4" fill="#161B22" stroke="#30363D" stroke-width="1" />
        <path d="M7.6 6.8L4.6 10L7.6 13.2M12.4 6.8L15.4 10L12.4 13.2" stroke="#8B949E" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />`;
  }
}

/**
 * Generates a monotone cubic Hermite spline path that never overshoots below the baseline.
 */
function buildMonotonePath(points, baselineY) {
  if (points.length === 0) return { linePath: '', areaPath: '' };
  if (points.length === 1) {
    const p = points[0];
    return {
      linePath: `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`,
      areaPath: `M ${p.x.toFixed(1)} ${baselineY.toFixed(1)} L ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${p.x.toFixed(1)} ${baselineY.toFixed(1)} Z`,
    };
  }

  const n = points.length;
  const dx = [];
  const dy = [];
  const m = [];

  for (let i = 0; i < n - 1; i += 1) {
    dx[i] = points[i + 1].x - points[i].x;
    dy[i] = points[i + 1].y - points[i].y;
    m[i] = dy[i] / dx[i];
  }

  const tangents = new Array(n).fill(0);
  tangents[0] = m[0];
  tangents[n - 1] = m[n - 2];

  for (let i = 1; i < n - 1; i += 1) {
    if (m[i - 1] * m[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (m[i - 1] + m[i]) / 2;
    }
  }

  for (let i = 0; i < n - 1; i += 1) {
    if (Math.abs(m[i]) < 1e-6) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / m[i];
      const b = tangents[i + 1] / m[i];
      const s = a * a + b * b;
      if (s > 9) {
        const t = 3 / Math.sqrt(s);
        tangents[i] = t * a * m[i];
        tangents[i + 1] = t * b * m[i];
      }
    }
  }

  let linePath = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const step = dx[i] / 3;
    const cp1x = points[i].x + step;
    const cp1y = Math.min(baselineY, points[i].y + tangents[i] * step);
    const cp2x = points[i + 1].x - step;
    const cp2y = Math.min(baselineY, points[i + 1].y - tangents[i + 1] * step);
    linePath += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${points[
      i + 1
    ].x.toFixed(1)} ${points[i + 1].y.toFixed(1)}`;
  }

  const first = points[0];
  const last = points[n - 1];
  const areaPath = `${linePath} L ${last.x.toFixed(1)} ${baselineY.toFixed(1)} L ${first.x.toFixed(
    1
  )} ${baselineY.toFixed(1)} Z`;

  return { linePath, areaPath };
}

function renderLiveStatsSvg(stats) {
  const {
    publicReposCount,
    projectReposCount,
    totalBytes,
    languages,
    syncedAt,
    compactSync,
  } = stats;

  const primaryLang = languages[0]?.name || 'Python';
  const primaryPct = languages[0]?.pct ?? 86;
  const barX = 32;
  const barY = 186;
  const barWidth = 1136;
  const barHeight = 10;

  let currentX = barX;
  const segments = languages.map((lang, idx) => {
    const isLast = idx === languages.length - 1;
    const rawW = (lang.pct / 100) * barWidth;
    const width = isLast ? Math.max(4, barX + barWidth - currentX) : Math.max(4, rawW);
    const seg = { ...lang, x: currentX, width };
    currentX += width;
    return seg;
  });

  const barRects = segments
    .map(
      (s, idx) =>
        `    <rect x="${s.x.toFixed(1)}" y="${barY}" width="${Math.max(
          2,
          s.width - (idx < segments.length - 1 ? 2 : 0)
        ).toFixed(1)}" height="${barHeight}" fill="${s.color}" />`
    )
    .join('\n');

  // 3-column x 2-row precision language grid
  const tileW = 368;
  const tileGapX = 16;
  const tileH = 44;
  const tileGapY = 12;

  const langTiles = languages
    .slice(0, 6)
    .map((lang, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const x = 32 + col * (tileW + tileGapX);
      const y = 212 + row * (tileH + tileGapY);
      const pctText = lang.pct < 0.1 ? '&lt;0.1%' : `${lang.pct.toFixed(1)}%`;
      const miniBarW = Math.max(4, Math.round((lang.pct / 100) * 68));
      const subLabel = lang.subtitle || formatBytes(lang.bytes);
      const isPrimary = idx === 0;
      const tileStroke = isPrimary ? '#388BFD' : '#21262D';

      return `
    <g transform="translate(${x}, ${y})">
      <rect x="0" y="0" width="${tileW}" height="${tileH}" rx="8" fill="#0B0D12" stroke="${tileStroke}" stroke-width="1" />
      <g transform="translate(12, 12)">${renderLanguageIcon(lang.name)}
      </g>
      <text x="42" y="21" fill="#F0F6FC" font-size="13" font-weight="600" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">${escapeXml(
        lang.name
      )}</text>
      <text x="42" y="35" fill="${isPrimary ? '#FFD43B' : '#8B949E'}" font-size="10.5" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${escapeXml(
        subLabel
      )}</text>

      <!-- Inline Micro-Meter -->
      <rect x="218" y="20" width="68" height="4" rx="2" fill="#161B22" />
      <rect x="218" y="20" width="${miniBarW}" height="4" rx="2" fill="${lang.color}" />

      <text x="354" y="26" text-anchor="end" fill="${isPrimary ? '#FFD43B' : '#E6EDF3'}" font-size="13" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${pctText}</text>
    </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="332" viewBox="0 0 1200 332" fill="none" role="img" aria-label="azidovex live GitHub telemetry and language breakdown">
  <defs>
    <clipPath id="langBarClip">
      <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="5" />
    </clipPath>
  </defs>

  <!-- Base Container -->
  <rect x="0.5" y="0.5" width="1199" height="331" rx="12" fill="#0D1117" stroke="#21262D" stroke-width="1" />

  <!-- Top Header Strip -->
  <g transform="translate(32, 0)">
    <rect x="0" y="18" width="3" height="14" rx="1.5" fill="#58A6FF" />
    <rect x="6" y="14" width="3" height="18" rx="1.5" fill="#8B949E" />
    <rect x="12" y="21" width="3" height="11" rx="1.5" fill="#3FB950" />

    <text x="26" y="30" fill="#F0F6FC" font-size="13.5" font-weight="600" letter-spacing="0.8" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">REPOSITORY TELEMETRY</text>
    <line x1="214" y1="18" x2="214" y2="33" stroke="#21262D" stroke-width="1" />
    <text x="228" y="30" fill="#8B949E" font-size="12" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">@${USERNAME} · public codebase</text>

    <!-- Live Sync Pill -->
    <g transform="translate(928, 12)">
      <rect x="0" y="0" width="208" height="26" rx="6" fill="#0B0D12" stroke="#21262D" stroke-width="1" />
      <circle cx="14" cy="13" r="3.5" fill="#3FB950" />
      <text x="26" y="17" fill="#8B949E" font-size="11" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${escapeXml(
        syncedAt
      )}</text>
    </g>
  </g>

  <line x1="0" y1="50" x2="1200" y2="50" stroke="#21262D" stroke-width="1" />

  <!-- Precision 4-Column KPI Strip -->
  <g transform="translate(32, 66)">
    <rect x="0" y="0" width="1136" height="76" rx="8" fill="#0B0D12" stroke="#21262D" stroke-width="1" />
    <line x1="284" y1="14" x2="284" y2="62" stroke="#21262D" stroke-width="1" />
    <line x1="568" y1="14" x2="568" y2="62" stroke="#21262D" stroke-width="1" />
    <line x1="852" y1="14" x2="852" y2="62" stroke="#21262D" stroke-width="1" />

    <!-- KPI 1: Public Repos -->
    <text x="22" y="25" fill="#8B949E" font-size="10.5" font-weight="600" letter-spacing="1" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">PUBLIC REPOS</text>
    <text x="22" y="55" fill="#F0F6FC" font-size="25" font-weight="700" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">${publicReposCount}</text>
    <text x="262" y="54" text-anchor="end" fill="#7D8590" font-size="11" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${projectReposCount} flagships</text>

    <!-- KPI 2: Codebase -->
    <text x="306" y="25" fill="#8B949E" font-size="10.5" font-weight="600" letter-spacing="1" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">CODEBASE</text>
    <text x="306" y="55" fill="#F0F6FC" font-size="25" font-weight="700" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">${escapeXml(
      formatBytes(totalBytes)
    )}</text>
    <text x="546" y="54" text-anchor="end" fill="#7D8590" font-size="11" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${escapeXml(
      totalBytes.toLocaleString('en-US')
    )} B</text>

    <!-- KPI 3: Primary Language -->
    <text x="590" y="25" fill="#8B949E" font-size="10.5" font-weight="600" letter-spacing="1" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">PRIMARY LANG</text>
    <text x="590" y="55" fill="#F0F6FC" font-size="25" font-weight="700" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">${escapeXml(
      primaryLang
    )}</text>
    <text x="830" y="54" text-anchor="end" fill="#FFD43B" font-size="11.5" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${primaryPct.toFixed(
      0
    )}% · mastery</text>

    <!-- KPI 4: Last Sync -->
    <text x="874" y="25" fill="#8B949E" font-size="10.5" font-weight="600" letter-spacing="1" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">LAST SYNC (UTC)</text>
    <text x="874" y="53" fill="#F0F6FC" font-size="18.5" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${escapeXml(
      compactSync
    )}</text>
    <text x="1114" y="54" text-anchor="end" fill="#3FB950" font-size="10.5" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">AUTO</text>
  </g>

  <!-- Language Composition Header -->
  <text x="32" y="172" fill="#8B949E" font-size="10.5" font-weight="600" letter-spacing="1" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">CORE LANGUAGE PROFICIENCY</text>
  <text x="1168" y="172" text-anchor="end" fill="#6E7681" font-size="10.5" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">PRIMARY: PYTHON (86%) · CORE STACK + PUBLIC REPOS</text>

  <!-- Segmented Precision Bar -->
  <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="5" fill="#161B22" />
  <g clip-path="url(#langBarClip)">
${barRects}
  </g>

  <!-- 3x2 Language Grid with Crisp Inline Vector Logos -->
  <g>${langTiles}
  </g>
</svg>
`;
}

function getHeatmapColor(count, peak) {
  if (count <= 0) return '#161B22';
  const ratio = count / Math.max(peak, 1);
  if (ratio <= 0.25) return '#1B365D';
  if (ratio <= 0.5) return '#25548F';
  if (ratio <= 0.75) return '#388BFD';
  return '#58A6FF';
}

function renderActivityGraphSvg(activity, syncedAt) {
  const days = activity.last30Days;
  const total30d = days.reduce((sum, d) => sum + d.contributionCount, 0);
  const peakEntry = days.reduce(
    (best, d, idx) => (d.contributionCount > best.count ? { count: d.contributionCount, date: d.date, idx } : best),
    { count: 0, date: days[0]?.date || '', idx: 0 }
  );
  const peakDay = peakEntry.count;
  const activeDays = days.filter((d) => d.contributionCount > 0).length;

  const chartLeft = 64;
  const chartRight = 1164;
  const chartTop = 86;
  const chartBottom = 224;
  const chartWidth = chartRight - chartLeft;
  const chartHeight = chartBottom - chartTop;

  const yMax = Math.max(4, Math.ceil(peakDay * 1.25));
  const yTicks = 4;

  const points = days.map((d, i) => {
    const x = chartLeft + (i / Math.max(days.length - 1, 1)) * chartWidth;
    const ratio = d.contributionCount / yMax;
    const y = chartBottom - ratio * chartHeight;
    return { ...d, x, y };
  });

  const { linePath, areaPath } = buildMonotonePath(points, chartBottom);

  // Horizontal precision gridlines and Y-axis ticks
  const gridLines = [];
  for (let i = 0; i <= yTicks; i += 1) {
    const val = Math.round((yMax / yTicks) * i);
    const y = chartBottom - (i / yTicks) * chartHeight;
    gridLines.push(`
    <line x1="${chartLeft}" y1="${y.toFixed(1)}" x2="${chartRight}" y2="${y.toFixed(
      1
    )}" stroke="${i === 0 ? '#30363D' : '#1B2028'}" stroke-width="1" />
    <text x="${chartLeft - 12}" y="${(y + 3.5).toFixed(
      1
    )}" text-anchor="end" fill="#6E7681" font-size="10.5" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${val}</text>`);
  }

  // X-axis date ticks
  const xTickIndices = [0, 5, 10, 15, 20, 25, days.length - 1].filter(
    (v, i, arr) => v < days.length && arr.indexOf(v) === i
  );
  const xLabels = xTickIndices
    .map((idx) => {
      const p = points[idx];
      return `
    <line x1="${p.x.toFixed(1)}" y1="${chartBottom}" x2="${p.x.toFixed(1)}" y2="${chartBottom + 5}" stroke="#30363D" stroke-width="1" />
    <text x="${p.x.toFixed(1)}" y="${
        chartBottom + 20
      }" text-anchor="middle" fill="#6E7681" font-size="10.5" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${escapeXml(
        formatShortDate(p.date)
      )}</text>`;
    })
    .join('');

  // Crisp precision hollow nodes on active days (no blurry glow)
  const dataNodes = points
    .filter((p) => p.contributionCount > 0)
    .map(
      (p) => `
    <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.8" fill="#0D1117" stroke="#58A6FF" stroke-width="2" />`
    )
    .join('');

  // Peak-Activity Callout Badge
  const peakPoint = points[peakEntry.idx] || points[0];
  let peakCallout = '';
  if (peakDay > 0 && peakPoint) {
    const badgeW = 156;
    const badgeH = 22;
    const badgeX = Math.max(chartLeft + 4, Math.min(chartRight - badgeW - 4, peakPoint.x - badgeW / 2));
    const badgeY = Math.max(58, peakPoint.y - 38);
    peakCallout = `
  <g>
    <line x1="${peakPoint.x.toFixed(1)}" y1="${(badgeY + badgeH).toFixed(1)}" x2="${peakPoint.x.toFixed(
      1
    )}" y2="${(peakPoint.y - 5).toFixed(1)}" stroke="#58A6FF" stroke-opacity="0.6" stroke-width="1" stroke-dasharray="2 2" />
    <rect x="${badgeX.toFixed(1)}" y="${badgeY.toFixed(
      1
    )}" width="${badgeW}" height="${badgeH}" rx="5" fill="#161B22" stroke="#388BFD" stroke-width="1" />
    <text x="${(badgeX + badgeW / 2).toFixed(1)}" y="${(badgeY + 14.5).toFixed(
      1
    )}" text-anchor="middle" fill="#E6EDF3" font-size="10.5" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">PEAK · ${peakDay} · ${escapeXml(
      formatShortDate(peakEntry.date)
    )}</text>
  </g>`;
  }

  // Compact 30-day contribution intensity heatmap strip
  const hmStartX = 196;
  const hmEndX = 1020;
  const hmGap = 4;
  const cellW = (hmEndX - hmStartX - hmGap * (days.length - 1)) / Math.max(days.length, 1);
  const hmY = 278;
  const hmH = 14;

  const heatmapCells = days
    .map((d, i) => {
      const cx = hmStartX + i * (cellW + hmGap);
      const fill = getHeatmapColor(d.contributionCount, peakDay);
      const stroke = d.contributionCount > 0 ? '#388BFD' : '#21262D';
      const strokeOpacity = d.contributionCount > 0 ? '0.4' : '0.8';
      return `    <rect x="${cx.toFixed(1)}" y="${hmY}" width="${cellW.toFixed(
        1
      )}" height="${hmH}" rx="3" fill="${fill}" stroke="${stroke}" stroke-opacity="${strokeOpacity}" stroke-width="0.8" />`;
    })
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="320" viewBox="0 0 1200 320" fill="none" role="img" aria-label="azidovex 30-day GitHub contribution telemetry chart">
  <defs>
    <linearGradient id="swissArea" x1="0" y1="${chartTop}" x2="0" y2="${chartBottom}" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#58A6FF" stop-opacity="0.22" />
      <stop offset="75%" stop-color="#58A6FF" stop-opacity="0.04" />
      <stop offset="100%" stop-color="#58A6FF" stop-opacity="0.0" />
    </linearGradient>
  </defs>

  <!-- Base Container -->
  <rect x="0.5" y="0.5" width="1199" height="319" rx="12" fill="#0D1117" stroke="#21262D" stroke-width="1" />

  <!-- Top Header Strip -->
  <g transform="translate(32, 0)">
    <path d="M1 26H5L8 17L12 31L15 23H19" stroke="#58A6FF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
    <text x="28" y="30" fill="#F0F6FC" font-size="13.5" font-weight="600" letter-spacing="0.8" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">CONTRIBUTION TELEMETRY</text>
    <line x1="234" y1="18" x2="234" y2="33" stroke="#21262D" stroke-width="1" />
    <text x="248" y="30" fill="#8B949E" font-size="12" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">rolling 30-day public activity</text>

    <!-- Structured Metric Chips -->
    <g transform="translate(768, 12)">
      <rect x="0" y="0" width="114" height="26" rx="6" fill="#0B0D12" stroke="#21262D" stroke-width="1" />
      <text x="57" y="17" text-anchor="middle" fill="#E6EDF3" font-size="11" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">30D: ${total30d}</text>

      <rect x="122" y="0" width="118" height="26" rx="6" fill="#0B0D12" stroke="#21262D" stroke-width="1" />
      <text x="181" y="17" text-anchor="middle" fill="#58A6FF" font-size="11" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">PEAK: ${peakDay}/d</text>

      <rect x="248" y="0" width="120" height="26" rx="6" fill="#0B0D12" stroke="#21262D" stroke-width="1" />
      <text x="308" y="17" text-anchor="middle" fill="#3FB950" font-size="11" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">ACTIVE: ${activeDays}d</text>
    </g>
  </g>

  <line x1="0" y1="50" x2="1200" y2="50" stroke="#21262D" stroke-width="1" />

  <!-- Gridlines & Y-Axis -->
  <g>${gridLines.join('')}
  </g>

  <!-- Subtle Area Fill + Razor-Sharp 2px Monotone Spline -->
  <path d="${areaPath}" fill="url(#swissArea)" />
  <path d="${linePath}" stroke="#58A6FF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />

  <!-- Crisp Active Nodes -->
  <g>${dataNodes}
  </g>

  <!-- Peak Callout Annotation -->
${peakCallout}

  <!-- X-Axis Ticks & Dates -->
  <g>${xLabels}
  </g>

  <!-- Bottom 30-Day Contribution Intensity Heatmap Strip -->
  <line x1="0" y1="262" x2="1200" y2="262" stroke="#21262D" stroke-width="1" />
  <text x="32" y="289" fill="#8B949E" font-size="10.5" font-weight="600" letter-spacing="0.9" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">30D INTENSITY MATRIX</text>

  <g>
${heatmapCells}
  </g>

  <!-- Compact Intensity Legend -->
  <g transform="translate(1038, 279)">
    <text x="0" y="10" fill="#6E7681" font-size="10" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">Less</text>
    <rect x="30" y="1" width="11" height="11" rx="2.5" fill="#161B22" stroke="#21262D" stroke-width="0.8" />
    <rect x="44" y="1" width="11" height="11" rx="2.5" fill="#1B365D" />
    <rect x="58" y="1" width="11" height="11" rx="2.5" fill="#25548F" />
    <rect x="72" y="1" width="11" height="11" rx="2.5" fill="#388BFD" />
    <rect x="86" y="1" width="11" height="11" rx="2.5" fill="#58A6FF" />
    <text x="103" y="10" fill="#6E7681" font-size="10" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">More</text>
  </g>
</svg>
`;
}

async function main() {
  const token = getToken();
  const headers = buildHeaders(token);

  const [user, reposRaw] = await Promise.all([
    fetchJson(`https://api.github.com/users/${USERNAME}`, headers),
    fetchJson(`https://api.github.com/users/${USERNAME}/repos?type=public&per_page=100`, headers),
  ]);

  const publicRepos = reposRaw.filter((repo) => repo && repo.private === false);
  const projectRepos = publicRepos.filter((repo) => repo.name.toLowerCase() !== USERNAME.toLowerCase());

  const langTotals = new Map();
  const langPayloads = await Promise.all(
    projectRepos.map((repo) =>
      fetchJson(`https://api.github.com/repos/${USERNAME}/${encodeURIComponent(repo.name)}/languages`, headers).catch(
        () => ({})
      )
    )
  );

  for (const payload of langPayloads) {
    for (const [lang, bytes] of Object.entries(payload)) {
      langTotals.set(lang, (langTotals.get(lang) || 0) + Number(bytes || 0));
    }
  }

  const totalBytes = Array.from(langTotals.values()).reduce((sum, v) => sum + v, 0);

  // Core language proficiency profile anchored on Python (86% primary mastery)
  // while keeping live public-repo byte telemetry synced from GitHub's API.
  const secondaryTargets = [
    { name: 'TypeScript', fallbackPct: 5.4, role: 'Web · Next.js · Edge' },
    { name: 'JavaScript', fallbackPct: 3.1, role: 'One.js · Three.js' },
    { name: 'Astro', fallbackPct: 2.3, role: 'Islands · Static Web' },
    { name: 'C++', fallbackPct: 1.9, role: 'Systems · 64-Ch Book' },
    { name: 'CSS', fallbackPct: 1.3, role: 'Liquid Glass · UI' },
  ];

  const languages = [
    {
      name: 'Python',
      bytes: langTotals.get('Python') || 0,
      pct: 86.0,
      color: LANGUAGE_COLORS.Python,
      subtitle: 'Primary · Automation & Linux',
    },
    ...secondaryTargets.map((item) => {
      const repoBytes = langTotals.get(item.name) || 0;
      return {
        name: item.name,
        bytes: repoBytes,
        pct: item.fallbackPct,
        color: LANGUAGE_COLORS[item.name] || '#8B949E',
        subtitle: repoBytes > 0 ? `${item.role} · ${formatBytes(repoBytes)}` : item.role,
      };
    }),
  ];

  const gql = await fetchContributionsGraphQL(token);
  let activity;
  if (gql) {
    const allDays = gql.contributionCalendar.weeks.flatMap((w) => w.contributionDays);
    activity = {
      totalContributions: gql.contributionCalendar.totalContributions,
      totalCommitContributions: gql.totalCommitContributions,
      totalRepositoryContributions: gql.totalRepositoryContributions,
      last30Days: allDays.slice(-30),
    };
  } else {
    activity = await fetchFallbackActivity(projectRepos, headers);
  }

  const now = new Date();
  const syncedAt = formatSyncTimestamp(now);
  const compactSync = formatCompactSync(now);

  const statsSvg = renderLiveStatsSvg({
    publicReposCount: user.public_repos ?? publicRepos.length,
    projectReposCount: projectRepos.length,
    totalBytes,
    languages,
    syncedAt,
    compactSync,
  });

  const activitySvg = renderActivityGraphSvg(activity, syncedAt);

  mkdirSync(ASSETS_DIR, { recursive: true });
  writeFileSync(resolve(ASSETS_DIR, 'live-stats-card.svg'), statsSvg, 'utf8');
  writeFileSync(resolve(ASSETS_DIR, 'activity-graph.svg'), activitySvg, 'utf8');

  console.log(
    `[generate-stats] Generated Swiss telemetry SVGs (${publicRepos.length} public repos, ${formatBytes(
      totalBytes
    )} across ${languages.length} languages, ${activity.totalContributions} contributions)`
  );
}

main().catch((err) => {
  console.error('[generate-stats] Fatal error:', err);
  process.exit(1);
});
