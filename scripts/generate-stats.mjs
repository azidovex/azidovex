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
  TypeScript: '#38bdf8',
  Python: '#a78bfa',
  CSS: '#f472b6',
  Astro: '#fb923c',
  JavaScript: '#fbbf24',
  Shell: '#34d399',
  'C++': '#f87171',
  HTML: '#fb7185',
  Rust: '#fdba74',
  Go: '#22d3ee',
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
          totalPullRequestContributions
          totalIssueContributions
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

  // Fritsch-Carlson monotonicity clamp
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
    totalStars,
    totalForks,
    followers,
    totalContributions,
    totalCommits,
    totalBytes,
    languages,
    syncedAt,
  } = stats;

  const barX = 616;
  const barY = 104;
  const barWidth = 540;
  const barHeight = 14;

  // Build segmented language bar
  let currentX = barX;
  const segments = languages.map((lang, idx) => {
    const isLast = idx === languages.length - 1;
    const rawW = (lang.bytes / Math.max(totalBytes, 1)) * barWidth;
    const width = isLast ? Math.max(2, barX + barWidth - currentX) : Math.max(3, rawW);
    const seg = { ...lang, x: currentX, width };
    currentX += width;
    return seg;
  });

  const barRects = segments
    .map(
      (s) =>
        `    <rect x="${s.x.toFixed(1)}" y="${barY}" width="${s.width.toFixed(1)}" height="${barHeight}" fill="${
          s.color
        }" />`
    )
    .join('\n');

  // 2-column legend for up to 6 languages
  const legendItems = languages
    .slice(0, 6)
    .map((lang, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const lx = 616 + col * 276;
      const ly = 148 + row * 40;
      const pctText = lang.pct < 0.1 ? '&lt;0.1%' : `${lang.pct.toFixed(1)}%`;
      return `
    <g transform="translate(${lx}, ${ly})">
      <rect x="0" y="0" width="260" height="32" rx="8" fill="#ffffff" fill-opacity="0.025" stroke="#ffffff" stroke-opacity="0.06" />
      <circle cx="16" cy="16" r="4.5" fill="${lang.color}" />
      <text x="30" y="20" fill="#f1f5f9" font-size="12.5" font-weight="600" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">${escapeXml(
        lang.name
      )}</text>
      <text x="178" y="20" text-anchor="end" fill="#94a3b8" font-size="11" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${escapeXml(
        formatBytes(lang.bytes)
      )}</text>
      <text x="248" y="20" text-anchor="end" fill="#e2e8f0" font-size="11.5" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${pctText}</text>
    </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="330" viewBox="0 0 1200 330" fill="none" role="img" aria-label="azidovex live GitHub telemetry and language breakdown">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1200" y2="330" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#07070c" />
      <stop offset="52%" stop-color="#0b0a14" />
      <stop offset="100%" stop-color="#09070d" />
    </linearGradient>
    <radialGradient id="violetGlow" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(210 55) rotate(20) scale(360 190)">
      <stop offset="0%" stop-color="#8b5cf6" stop-opacity="0.16" />
      <stop offset="100%" stop-color="#8b5cf6" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="sunsetGlow" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(1030 275) rotate(-18) scale(340 175)">
      <stop offset="0%" stop-color="#f97316" stop-opacity="0.14" />
      <stop offset="100%" stop-color="#f97316" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="borderAccent" x1="0" y1="0" x2="1200" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#8b5cf6" stop-opacity="0.45" />
      <stop offset="50%" stop-color="#f97316" stop-opacity="0.35" />
      <stop offset="100%" stop-color="#fbbf24" stop-opacity="0.45" />
    </linearGradient>
    <linearGradient id="tileGlass" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.055" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.015" />
    </linearGradient>
    <clipPath id="langBarClip">
      <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="7" />
    </clipPath>
  </defs>

  <!-- Base Obsidian Canvas -->
  <rect x="1" y="1" width="1198" height="328" rx="20" fill="url(#bgGrad)" stroke="url(#borderAccent)" stroke-width="1.2" />
  <rect x="1" y="1" width="1198" height="328" rx="20" fill="url(#violetGlow)" />
  <rect x="1" y="1" width="1198" height="328" rx="20" fill="url(#sunsetGlow)" />

  <!-- Subtle top glass highlight -->
  <line x1="28" y1="1.5" x2="1172" y2="1.5" stroke="#ffffff" stroke-opacity="0.14" stroke-width="1" />

  <!-- Header Row -->
  <g transform="translate(36, 34)">
    <rect x="0" y="-12" width="10" height="24" rx="5" fill="#a78bfa" />
    <text x="20" y="5" fill="#f8fafc" font-size="16" font-weight="700" letter-spacing="0.4" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">LIVE GITHUB TELEMETRY</text>
    <text x="234" y="5" fill="#64748b" font-size="12" font-weight="500" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">@${USERNAME} · public repositories</text>

    <!-- Live Status Pill -->
    <g transform="translate(918, -14)">
      <rect x="0" y="0" width="210" height="28" rx="14" fill="#ffffff" fill-opacity="0.04" stroke="#ffffff" stroke-opacity="0.1" />
      <circle cx="16" cy="14" r="4" fill="#34d399">
        <animate attributeName="opacity" values="1;0.35;1" dur="2.6s" repeatCount="indefinite" />
      </circle>
      <text x="28" y="18" fill="#cbd5e1" font-size="11" font-weight="500" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${escapeXml(
        syncedAt
      )}</text>
    </g>
  </g>

  <line x1="36" y1="64" x2="1164" y2="64" stroke="#ffffff" stroke-opacity="0.07" />

  <!-- Vertical Column Divider -->
  <line x1="584" y1="80" x2="584" y2="274" stroke="#ffffff" stroke-opacity="0.08" />

  <!-- LEFT COLUMN: 2x2 Metric Tiles -->
  <g transform="translate(36, 82)">
    <text x="0" y="10" fill="#94a3b8" font-size="11" font-weight="600" letter-spacing="1.4" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">ACCOUNT METRICS</text>

    <!-- Tile 1: Public Repositories -->
    <g transform="translate(0, 24)">
      <rect x="0" y="0" width="250" height="76" rx="14" fill="url(#tileGlass)" stroke="#ffffff" stroke-opacity="0.09" />
      <text x="18" y="25" fill="#94a3b8" font-size="11.5" font-weight="500" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">Public Repositories</text>
      <text x="18" y="57" fill="#f8fafc" font-size="28" font-weight="700" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">${publicReposCount}</text>
      <rect x="172" y="16" width="62" height="22" rx="11" fill="#8b5cf6" fill-opacity="0.18" stroke="#a78bfa" stroke-opacity="0.35" />
      <text x="203" y="31" text-anchor="middle" fill="#c4b5fd" font-size="10.5" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">100% OSS</text>
    </g>

    <!-- Tile 2: Open-Source Codebase -->
    <g transform="translate(268, 24)">
      <rect x="0" y="0" width="250" height="76" rx="14" fill="url(#tileGlass)" stroke="#ffffff" stroke-opacity="0.09" />
      <text x="18" y="25" fill="#94a3b8" font-size="11.5" font-weight="500" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">Public Codebase</text>
      <text x="18" y="57" fill="#f8fafc" font-size="28" font-weight="700" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">${escapeXml(
        formatBytes(totalBytes)
      )}</text>
      <rect x="166" y="16" width="68" height="22" rx="11" fill="#38bdf8" fill-opacity="0.16" stroke="#38bdf8" stroke-opacity="0.35" />
      <text x="200" y="31" text-anchor="middle" fill="#7dd3fc" font-size="10.5" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${
        languages.length
      } LANGS</text>
    </g>

    <!-- Tile 3: Contributions & Commits -->
    <g transform="translate(0, 114)">
      <rect x="0" y="0" width="250" height="76" rx="14" fill="url(#tileGlass)" stroke="#ffffff" stroke-opacity="0.09" />
      <text x="18" y="25" fill="#94a3b8" font-size="11.5" font-weight="500" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">Public Contributions</text>
      <text x="18" y="57" fill="#f8fafc" font-size="28" font-weight="700" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">${totalContributions}</text>
      <text x="234" y="55" text-anchor="end" fill="#fb923c" font-size="11.5" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${totalCommits} commits</text>
    </g>

    <!-- Tile 4: Stars, Forks & Followers -->
    <g transform="translate(268, 114)">
      <rect x="0" y="0" width="250" height="76" rx="14" fill="url(#tileGlass)" stroke="#ffffff" stroke-opacity="0.09" />
      <text x="18" y="25" fill="#94a3b8" font-size="11.5" font-weight="500" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">Community Signals</text>
      <text x="18" y="56" fill="#fbbf24" font-size="20" font-weight="700" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">★ ${totalStars}</text>
      <text x="98" y="56" fill="#cbd5e1" font-size="20" font-weight="700" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">⑂ ${totalForks}</text>
      <text x="234" y="55" text-anchor="end" fill="#94a3b8" font-size="11.5" font-weight="500" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${followers} followers</text>
    </g>
  </g>

  <!-- RIGHT COLUMN: Language Composition -->
  <g>
    <text x="616" y="92" fill="#94a3b8" font-size="11" font-weight="600" letter-spacing="1.4" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">LANGUAGE DISTRIBUTION · BYTE BREAKDOWN</text>
    <text x="1156" y="92" text-anchor="end" fill="#64748b" font-size="11" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${escapeXml(
      totalBytes.toLocaleString('en-US')
    )} bytes</text>

    <!-- Bar Track -->
    <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="7" fill="#ffffff" fill-opacity="0.06" />
    <g clip-path="url(#langBarClip)">
${barRects}
    </g>
    <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="7" fill="none" stroke="#ffffff" stroke-opacity="0.14" />

    <!-- Language Legend Grid -->
${legendItems}
  </g>

  <!-- Footer Strip -->
  <line x1="36" y1="292" x2="1164" y2="292" stroke="#ffffff" stroke-opacity="0.06" />
  <text x="36" y="314" fill="#64748b" font-size="11" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">SELF-HOSTED SVG TELEMETRY · ZERO EXTERNAL CARD SERVICES · UPDATED VIA GITHUB ACTIONS</text>
  <text x="1164" y="314" text-anchor="end" fill="#94a3b8" font-size="11" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">azidovex.cv</text>
</svg>
`;
}

function renderActivityGraphSvg(activity, syncedAt) {
  const days = activity.last30Days;
  const total30d = days.reduce((sum, d) => sum + d.contributionCount, 0);
  const peakDay = days.reduce((max, d) => Math.max(max, d.contributionCount), 0);
  const activeDays = days.filter((d) => d.contributionCount > 0).length;

  const chartLeft = 72;
  const chartRight = 1152;
  const chartTop = 94;
  const chartBottom = 236;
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

  // Horizontal gridlines and Y-axis ticks
  const gridLines = [];
  for (let i = 0; i <= yTicks; i += 1) {
    const val = Math.round((yMax / yTicks) * i);
    const y = chartBottom - (i / yTicks) * chartHeight;
    gridLines.push(`
    <line x1="${chartLeft}" y1="${y.toFixed(1)}" x2="${chartRight}" y2="${y.toFixed(
      1
    )}" stroke="#ffffff" stroke-opacity="${i === 0 ? '0.14' : '0.06'}" ${
      i === 0 ? '' : 'stroke-dasharray="4 6"'
    } />
    <text x="${chartLeft - 14}" y="${(y + 4).toFixed(
      1
    )}" text-anchor="end" fill="#64748b" font-size="11" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${val}</text>`);
  }

  // X-axis date ticks (every 5 days + last day)
  const xTickIndices = [0, 5, 10, 15, 20, 25, days.length - 1].filter(
    (v, i, arr) => v < days.length && arr.indexOf(v) === i
  );
  const xLabels = xTickIndices
    .map((idx) => {
      const p = points[idx];
      return `    <text x="${p.x.toFixed(1)}" y="${
        chartBottom + 24
      }" text-anchor="middle" fill="#64748b" font-size="11" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${escapeXml(
        formatShortDate(p.date)
      )}</text>`;
    })
    .join('\n');

  // Glowing data nodes for active days
  const dataNodes = points
    .filter((p) => p.contributionCount > 0)
    .map(
      (p) => `
    <g>
      <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="10" fill="#fb923c" fill-opacity="0.16" />
      <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="5" fill="#0b0a14" stroke="#fbbf24" stroke-width="2.4" />
      <text x="${p.x.toFixed(1)}" y="${Math.max(chartTop - 6, p.y - 14).toFixed(
        1
      )}" text-anchor="middle" fill="#fde68a" font-size="11" font-weight="700" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">${
        p.contributionCount
      }</text>
    </g>`
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="304" viewBox="0 0 1200 304" fill="none" role="img" aria-label="azidovex 30-day GitHub contribution activity chart">
  <defs>
    <linearGradient id="actBg" x1="0" y1="0" x2="1200" y2="304" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#07070c" />
      <stop offset="50%" stop-color="#0c0a16" />
      <stop offset="100%" stop-color="#09070d" />
    </linearGradient>
    <linearGradient id="actBorder" x1="0" y1="0" x2="1200" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#8b5cf6" stop-opacity="0.42" />
      <stop offset="50%" stop-color="#f97316" stop-opacity="0.4" />
      <stop offset="100%" stop-color="#fbbf24" stop-opacity="0.42" />
    </linearGradient>
    <linearGradient id="curveStroke" x1="${chartLeft}" y1="0" x2="${chartRight}" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#8b5cf6" />
      <stop offset="52%" stop-color="#f97316" />
      <stop offset="100%" stop-color="#fbbf24" />
    </linearGradient>
    <linearGradient id="areaFill" x1="0" y1="${chartTop}" x2="0" y2="${chartBottom}" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#f97316" stop-opacity="0.34" />
      <stop offset="55%" stop-color="#8b5cf6" stop-opacity="0.14" />
      <stop offset="100%" stop-color="#8b5cf6" stop-opacity="0.0" />
    </linearGradient>
    <filter id="lineGlow" x="-4%" y="-20%" width="108%" height="140%">
      <feGaussianBlur stdDeviation="3.5" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  </defs>

  <!-- Base Container -->
  <rect x="1" y="1" width="1198" height="302" rx="20" fill="url(#actBg)" stroke="url(#actBorder)" stroke-width="1.2" />
  <line x1="28" y1="1.5" x2="1172" y2="1.5" stroke="#ffffff" stroke-opacity="0.14" stroke-width="1" />

  <!-- Header -->
  <g transform="translate(36, 36)">
    <rect x="0" y="-12" width="10" height="24" rx="5" fill="#fb923c" />
    <text x="20" y="5" fill="#f8fafc" font-size="16" font-weight="700" letter-spacing="0.4" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">CONTRIBUTION VELOCITY</text>
    <text x="242" y="5" fill="#64748b" font-size="12" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">Rolling 30-Day Public Activity Curve</text>

    <!-- Summary Pills -->
    <g transform="translate(724, -14)">
      <rect x="0" y="0" width="128" height="28" rx="14" fill="#8b5cf6" fill-opacity="0.14" stroke="#a78bfa" stroke-opacity="0.32" />
      <text x="64" y="18" text-anchor="middle" fill="#ddd6fe" font-size="11.5" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">30D: ${total30d} events</text>

      <rect x="138" y="0" width="124" height="28" rx="14" fill="#f97316" fill-opacity="0.14" stroke="#fb923c" stroke-opacity="0.35" />
      <text x="200" y="18" text-anchor="middle" fill="#fed7aa" font-size="11.5" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">PEAK: ${peakDay}/day</text>

      <rect x="272" y="0" width="132" height="28" rx="14" fill="#fbbf24" fill-opacity="0.12" stroke="#fbbf24" stroke-opacity="0.32" />
      <text x="338" y="18" text-anchor="middle" fill="#fef08a" font-size="11.5" font-weight="600" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">ACTIVE: ${activeDays} days</text>
    </g>
  </g>

  <line x1="36" y1="64" x2="1164" y2="64" stroke="#ffffff" stroke-opacity="0.07" />

  <!-- Gridlines & Y-Axis -->
  <g>${gridLines.join('')}
  </g>

  <!-- Area Fill & Smooth Monotone Spline -->
  <path d="${areaPath}" fill="url(#areaFill)" />
  <path d="${linePath}" stroke="url(#curveStroke)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" filter="url(#lineGlow)" />

  <!-- Glowing Active Day Nodes -->
  <g>${dataNodes}
  </g>

  <!-- X-Axis Labels -->
  <g>
${xLabels}
  </g>

  <!-- Bottom Caption -->
  <text x="36" y="288" fill="#64748b" font-size="10.5" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">SOURCE: GITHUB PUBLIC CONTRIBUTIONS API · @${USERNAME}</text>
  <text x="1164" y="288" text-anchor="end" fill="#64748b" font-size="10.5" font-family="'JetBrains Mono', 'SFMono-Regular', Consolas, monospace">SYNCED ${escapeXml(
    syncedAt
  )}</text>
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

  // Strictly public repos only
  const publicRepos = reposRaw.filter((repo) => repo && repo.private === false);

  // Exclude profile README repo itself from project language byte breakdown so code stats stay authentic
  const projectRepos = publicRepos.filter((repo) => repo.name.toLowerCase() !== USERNAME.toLowerCase());

  const totalStars = publicRepos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0);
  const totalForks = publicRepos.reduce((sum, r) => sum + (r.forks_count || 0), 0);

  // Aggregate language bytes across public project repos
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
  const languages = Array.from(langTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name, bytes]) => ({
      name,
      bytes,
      pct: totalBytes > 0 ? (bytes / totalBytes) * 100 : 0,
      color: LANGUAGE_COLORS[name] || '#94a3b8',
    }));

  // Fetch contribution activity (GraphQL preferred, REST fallback)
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

  const syncedAt = formatSyncTimestamp(new Date());

  const statsSvg = renderLiveStatsSvg({
    publicReposCount: user.public_repos ?? publicRepos.length,
    totalStars,
    totalForks,
    followers: user.followers ?? 0,
    totalContributions: activity.totalContributions,
    totalCommits: activity.totalCommitContributions,
    totalBytes,
    languages,
    syncedAt,
  });

  const activitySvg = renderActivityGraphSvg(activity, syncedAt);

  mkdirSync(ASSETS_DIR, { recursive: true });
  writeFileSync(resolve(ASSETS_DIR, 'live-stats-card.svg'), statsSvg, 'utf8');
  writeFileSync(resolve(ASSETS_DIR, 'activity-graph.svg'), activitySvg, 'utf8');

  console.log(
    `[generate-stats] Generated live-stats-card.svg and activity-graph.svg (${publicRepos.length} public repos, ${formatBytes(
      totalBytes
    )} across ${languages.length} languages, ${activity.totalContributions} contributions)`
  );
}

main().catch((err) => {
  console.error('[generate-stats] Fatal error:', err);
  process.exit(1);
});
