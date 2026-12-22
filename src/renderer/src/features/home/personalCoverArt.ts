/**
 * Generates folded-silk gradient & minimalist line-art SVG data URIs
 * for personalized mixes, mood stations, and replay collections.
 * Returning a data:image/svg+xml URI ensures the exact same artwork renders on Home cards,
 * PersonalPlaylistDetail headers, and artwork-derived theme colors.
 */

const cache = new Map<string, string>();

function toDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/\s+/g, ' ').trim())}`;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const heart =
  'M167.5 305.5 44 182A82.5 82.5 0 0 1 160.7 65.3L167.5 72 174.3 65.3A82.5 82.5 0 0 1 291 182Z';

function moodArtworkSvg(title: string, shape: 'square' | 'portrait'): string | null {
  const height = shape === 'portrait' ? 447 : 335;
  const transform = shape === 'portrait' ? ' transform="translate(0 14)"' : '';
  function draw(background: string, stroke: string, lines: string) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="335" height="${height}" viewBox="0 0 335 ${height}">
      <rect width="335" height="${height}" fill="${background}"/>
      <g fill="none" stroke="${stroke}" stroke-width="4.7"${transform}>${lines}</g></svg>`;
  }
  if (title.includes('心碎'))
    return draw(
      '#f63b23',
      '#ffb39d',
      `<path d="${heart}" pathLength="1100" stroke-dasharray="36 19" stroke-dashoffset="18"/>`,
    );
  if (title.includes('爱情')) return draw('#ff52a7', '#ffb5c7', `<path d="${heart}"/>`);
  if (title.includes('悠闲'))
    return draw(
      '#34b8ff',
      '#9de1ff',
      `
    <ellipse cx="167.5" cy="61.5" rx="73.5" ry="31.5"/>
    <ellipse cx="167.5" cy="142" rx="114" ry="49"/>
    <ellipse cx="167.5" cy="249.5" rx="138.5" ry="59"/>`,
    );
  if (title.includes('专注'))
    return draw(
      '#ff8c01',
      '#ffdfb4',
      `
    <circle cx="167.5" cy="170.5" r="139.5"/>
    <circle cx="167.5" cy="170.5" r="94.5"/>
    <circle cx="167.5" cy="170.5" r="49.5"/>`,
    );
  if (title.includes('精力'))
    return draw(
      '#1dbb36',
      '#d6eab1',
      '<path d="M37 206.5 164.5 40.5H298L176 171.5H298L37 301.5 136 206.5Z"/>',
    );
  if (title.includes('开心'))
    return draw(
      '#ffb200',
      '#ffebbc',
      '<path d="M167.5 29A232 232 0 0 0 306 167.5 232 232 0 0 0 167.5 306 232 232 0 0 0 29 167.5 232 232 0 0 0 167.5 29Z"/>',
    );
  if (title.includes('Blue') || title.includes('忧郁'))
    return draw(
      '#283fbb',
      '#63c7f2',
      `
    <path d="M178 34C101 34 39 56 39 83S101 131 178 131
      C243 131 296 120 296 107S243 82 178 82
      C113 82 60 104 60 131S113 179 178 179
      C228 179 268 172 268 162S228 145 178 145
      C124 145 81 162 81 183S124 221 178 221
      C216 221 247 215 247 207S216 193 178 193
      C136 193 101 207 101 225S136 256 178 256
      C209 256 234 251 234 245S209 235 178 235
      C143 235 115 246 115 260S143 284 178 284
      C201 284 220 280 220 277S201 270 178 270
      C147 270 122 279 122 291S147 311.5 178 311.5"/>`,
    );
  return null;
}

// Draw in the square artwork's coordinate space. Only the background stretches on portrait cards.
function mixBackground(title: string) {
  const blur = [3, 10, 22, 45]
    .map(
      (n) =>
        `<filter id="b${n}" x="-60%" y="-60%" width="220%" height="220%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${n}"/></filter>`,
    )
    .join('');
  const base = (color: string) =>
    `<defs>${blur}</defs><rect width="600" height="600" fill="${color}"/>`;
  const fold = (color: string, softness: number, path: string) =>
    `<path fill="${color}" filter="url(#b${softness})" d="${path}"/>`;
  const glow = (
    color: string,
    softness: number,
    x: number,
    y: number,
    rx: number,
    ry: number,
    angle = 0,
  ) =>
    `<ellipse fill="${color}" filter="url(#b${softness})" cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(${angle} ${x} ${y})"/>`;
  switch (title) {
    case '音乐新发现':
      return (
        base('#ff8c99') +
        glow('#ff6a5f', 45, 35, 590, 140, 95) +
        glow('#ffafbc', 45, 273, 529, 208, 65) +
        glow('#ffa597', 45, 506, 521, 130, 100) +
        glow('#ffa697', 22, 257, 153, 145, 86, 28) +
        fold('#ff515e', 10, 'M100 -60H660V65C510 94 480 160 382 173C342 56 251 100 100 -60') +
        glow('#ff7964', 45, 328, 99, 158, 62, 20) +
        fold('#ff001a', 10, 'M-55 -30H83C104 49 135 24 162 92S267 212 355 235Q198 353 81 172Z') +
        glow('#ff0072', 22, 132, 133, 89, 40, 29) +
        glow('#ff0000', 22, 183, 210, 74, 40, 35) +
        fold('#ff415e', 22, 'M-30 315Q180 465 300 295T660 158L625 254Q411 612 -30 315') +
        glow('#ff002f', 22, 408, 342, 164, 58, -24) +
        glow('#ff007d', 22, 437, 300, 118, 54, -28) +
        fold(
          '#ffacc0',
          10,
          'M190 415Q253 291 337 254C454 211 416 199 519 166Q520 220 384 259T190 415',
        ) +
        glow('#ff947e', 22, 117, 320, 102, 51, 10)
      );
    case '爱不释耳':
      return (
        base('#c25600') +
        glow('#d77900', 45, 363, 227, 280, 265) +
        fold('#c43400', 3, 'M-40 -36C363 -52 470 318 393 612L-40 650Z') +
        glow('#ee7d00', 45, 160, 340, 210, 405, -12) +
        glow('#fda000', 45, 124, 171, 212, 145, 13) +
        glow('#ffbd00', 45, -40, 166, 110, 215) +
        glow('#ed8900', 22, 38, 451, 121, 111) +
        glow('#df6200', 22, 104, 484, 33, 120, 12) +
        glow('#ffae00', 22, 175, 569, 41, 109, 28)
      );
    case '你的精选集':
      return (
        base('#51287f') +
        glow('#7329ad', 45, 354, 365, 255, 256) +
        glow('#6011ff', 45, 384, 18, 352, 116) +
        glow('#f06ba7', 22, 438, 303, 182, 215, 31) +
        glow('#b24e90', 45, 432, 455, 103, 75) +
        fold('#5612ee', 3, 'M-50 -90C333 -40 555 153 498 302C456 439 278 338 172 487L-50 530Z') +
        glow('#52209a', 45, 0, 37, 113, 122) +
        glow('#7b20d6', 22, 260, 45, 121, 33, -12) +
        glow('#541e92', 45, 34, 458, 123, 105) +
        glow('#a012ff', 45, 204, 547, 161, 199, 26) +
        glow('#cb52ca', 45, 363, 403, 130, 97, -21) +
        glow('#e767ad', 22, 535, 340, 49, 88, -4)
      );
    case '放松歌单':
      return (
        base('#0aa7b9') +
        glow('#6bdbda', 45, 404, 463, 158, 99, -34) +
        fold('#00986d', 22, 'M-50 -50H670L394 411Q221 479 -50 600Z') +
        glow('#00bf58', 45, 484, 148, 82, 174, 24) +
        fold('#0d5f7f', 3, 'M-40 -40H238Q400 330 359 391C320 427 168 397 140 477Q98 577 -40 591Z') +
        glow('#11467c', 45, 92, 282, 198, 202) +
        glow('#06888a', 45, 310, 88, 85, 275, -30) +
        glow('#0aa688', 45, 417, 119, 71, 204, -18)
      );
    case '能量充电':
      return (
        base('#ed1100') +
        glow('#de0000', 22, 500, 180, 223, 198) +
        glow('#e35200', 45, 154, 260, 133, 190, -18) +
        glow('#ff6f00', 22, 452, 391, 111, 230, 13) +
        glow('#f4df00', 45, 421, 409, 99, 180, 14) +
        glow('#ff5750', 10, 422, 289, 23, 94, 17) +
        fold(
          '#dd0000',
          10,
          'M-20 141C123 260 -71 331 236 460Q359 514 353 660H265C197 472 61 592 -20 141',
        )
      );
  }
}

function foldedSilkBackground(title: string, width: number, height: number, index: number): string {
  const sx = width / 600;
  const sy = height / 600;
  if (title.includes('久违') || title.includes('放松')) {
    // Deep ocean teal-blue + emerald green + luminous cyan wave (matches 放松歌单 screenshot)
    return `
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#0a528a"/>
          <stop offset="55%" stop-color="#057a9c"/>
          <stop offset="100%" stop-color="#00b4d8"/>
        </linearGradient>
        <filter id="b1" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="36"/></filter>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#bg)"/>
      <g transform="scale(${sx} ${sy})">
        <ellipse cx="490" cy="180" rx="220" ry="260" fill="#00c853" opacity="0.75" filter="url(#b1)"/>
        <path d="M-40 380 C160 340 360 220 520 120 L640 240 L640 640 L-40 640 Z" fill="#00d2ff" opacity="0.65" filter="url(#b1)"/>
        <path d="M-40 -40 L380 -40 C300 180 220 320 -40 440 Z" fill="#04396c" opacity="0.75" filter="url(#b1)"/>
      </g>`;
  }
  if (title.includes('能量') || index % 4 === 0) {
    // Fiery crimson-orange with glowing yellow silk core (matches 能量充电 / Replay '26 screenshot)
    return `
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#ff2e00"/>
          <stop offset="55%" stop-color="#ff5500"/>
          <stop offset="100%" stop-color="#d61a00"/>
        </linearGradient>
        <filter id="b1" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="34"/></filter>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#bg)"/>
      <g transform="scale(${sx} ${sy})">
        <path d="M360 -40 C480 120 560 310 470 520 C420 620 260 640 160 560 C270 430 320 270 250 100 Z" fill="#ffdf00" opacity="0.92" filter="url(#b1)"/>
        <path d="M-40 120 C140 180 240 310 300 470 C190 540 60 560 -40 500 Z" fill="#b80000" opacity="0.65" filter="url(#b1)"/>
      </g>`;
  }
  if (index % 4 === 1) {
    return `
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#a3e635"/>
          <stop offset="55%" stop-color="#22c55e"/>
          <stop offset="100%" stop-color="#059669"/>
        </linearGradient>
        <filter id="b1" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="36"/></filter>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#bg)"/>
      <g transform="scale(${sx} ${sy})">
        <ellipse cx="470" cy="140" rx="220" ry="200" fill="#d9f99d" opacity="0.7" filter="url(#b1)"/>
        <ellipse cx="140" cy="480" rx="230" ry="200" fill="#047857" opacity="0.65" filter="url(#b1)"/>
      </g>`;
  }
  if (index % 4 === 2) {
    return `
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#2563eb"/>
          <stop offset="55%" stop-color="#4f46e5"/>
          <stop offset="100%" stop-color="#7c3aed"/>
        </linearGradient>
        <filter id="b1" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="36"/></filter>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#bg)"/>
      <g transform="scale(${sx} ${sy})">
        <ellipse cx="480" cy="130" rx="210" ry="200" fill="#22d3ee" opacity="0.72" filter="url(#b1)"/>
        <ellipse cx="150" cy="490" rx="220" ry="200" fill="#581c87" opacity="0.68" filter="url(#b1)"/>
      </g>`;
  }
  return `
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#ec4899"/>
        <stop offset="55%" stop-color="#e11d48"/>
        <stop offset="100%" stop-color="#9333ea"/>
      </linearGradient>
      <filter id="b1" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="36"/></filter>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#bg)"/>
    <g transform="scale(${sx} ${sy})">
      <ellipse cx="470" cy="150" rx="210" ry="190" fill="#fda4af" opacity="0.72" filter="url(#b1)"/>
      <ellipse cx="150" cy="480" rx="220" ry="200" fill="#6b21a8" opacity="0.68" filter="url(#b1)"/>
    </g>`;
}

function replayArtwork(title: string, height: number) {
  const match = /^(?:(\d{4})\s*音乐回忆|音乐回忆\s*(\d{4}))$/.exec(title);
  if (!match && title !== '音乐回忆：历年总览') return null;
  const year = match?.[1] ?? match?.[2];
  // Anchor the reference years. Rotate other years by the golden angle independent of shelf order.
  const hue = ((((Number(year ?? 2026) - 2026) * 137.508) % 360) + 360) % 360;
  const [left, middle, right, bottom, end, light] = !year
    ? ['#7045cd', '#009bca', '#00e0c0', '#ff0065', '#ff9000', '#ffd0da']
    : year === '2026'
      ? ['#ff8000', '#ff4200', '#ff0019', '#ff9900', '#ff2700', '#ffb0a2']
      : year === '2025'
        ? ['#b3cc00', '#00d563', '#00e4aa', '#ff8000', '#00dc8b', '#d8bd00']
        : year === '2024'
          ? ['#00d66a', '#00dace', '#00afff', '#ffbb00', '#00e5b5', '#c4e68b']
          : [0, 38, 75, -44, 28, 12].map(
              (offset, i) => `hsl(${hue + offset},96%,${i === 5 ? 78 : 49}%)`,
            );
  const lower =
    year === '2025' ? '#ffba00' : year === '2024' ? '#d1c300' : !year ? '#ff155f' : middle;
  const digits = year?.slice(-2);
  const glyphs: Record<string, string> = {
    '2': 'M2 74C2 31 35 0 82 0C128 0 161 28 161 68C161 99 145 117 110 152L52 209H165V240H4V214L90 128C118 100 125 88 125 69C125 47 106 30 82 30C55 30 37 48 37 74Z',
    '4': 'M101 240V193H-17V161L83 4H136V162H169V193H136V240ZM101 162V32L17 162Z',
    '5': 'M0 174H35C39 198 58 213 84 213C114 213 134 192 134 163C134 134 113 114 84 114C65 114 48 123 37 140H4L16 4H156V35H45L39 110Q59 85 93 85C137 85 170 117 170 162C170 209 134 244 84 244C37 244 3 216 0 174Z',
    '6': 'M170 61H133C128 42 112 31 90 31C54 31 32 65 30 123C41 99 66 85 96 85C141 85 173 118 173 162C173 209 136 244 87 244C29 244 -6 201 -6 126C-6 47 30 0 90 0C132 0 163 24 170 61ZM36 163A50 49 0 1 0 136 163A50 49 0 1 0 36 163Z',
  };
  const caption = (y: number, label: string) =>
    `<text x="25" y="${y}" fill="white" stroke="white" stroke-width="2" font-size="66" font-family="'PingFang SC','Microsoft YaHei',sans-serif">${label}</text>`;
  const shift = height === 600 ? 0 : 48;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 ${height}">
    <defs>
      <linearGradient id="top" x1=".08" y1=".19" x2=".92" y2=".58"><stop stop-color="${left}"/><stop offset=".48" stop-color="${middle}"/><stop offset="1" stop-color="${right}"/></linearGradient>
      <linearGradient id="bottom" x1=".07" y1=".74" x2="1" y2="${year === '2024' ? '.68' : year === '2025' ? '.12' : !year ? '.96' : '.36'}"><stop stop-color="${bottom}"/><stop offset=".24" stop-color="${bottom}"/><stop offset="${year === '2025' ? '.62' : '.54'}" stop-color="${lower}"/><stop offset="1" stop-color="${end}"/></linearGradient>
      <linearGradient id="edge"><stop stop-color="white" stop-opacity="0"/><stop offset=".62" stop-color="white"/></linearGradient>
      <mask id="sharp"><rect width="600" height="600" fill="url(#edge)"/></mask>
      <filter id="soft" x="-30%" y="-30%" width="160%" height="160%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="13"/></filter>
      <path id="fold" d="M-60 -60H650L600 98C565 208 465 285 355 285Q140 285 -60 275Z"/>
    </defs>
    <g transform="scale(1 ${(285 + shift) / 285})">
      <rect width="600" height="800" fill="url(#bottom)"/>
      <use href="#fold" transform="translate(0 16)" fill="${light}" filter="url(#soft)"/>
      <use href="#fold" fill="url(#top)" filter="url(#soft)"/>
      <use href="#fold" fill="url(#top)" mask="url(#sharp)"/>
    </g>
    ${caption(233 + shift, '音乐回忆')}
    ${
      digits
        ? `<g transform="translate(0 ${326 + shift})" fill="white" fill-rule="evenodd">
      <path d="M40 0H72L51 74H28Z"/>
      ${Array.from(digits)
        .map(
          (digit, i) =>
            `<g transform="translate(${80 + i * 183} 0)">${glyphs[digit] ? `<path d="${glyphs[digit]}"/>` : `<text y="240" font-size="334" font-family="Arial,sans-serif">${digit}</text>`}</g>`,
        )
        .join('')}
    </g>`
        : caption(559 + shift, '历年总览')
    }
  </svg>`;
}

export function personalCoverArt(
  title: string,
  shape: 'square' | 'portrait' = 'square',
  index = 0,
): string {
  const key = `${shape}:${index}:${title}`;
  const existing = cache.get(key);
  if (existing) return existing;

  const height = shape === 'portrait' ? 800 : 600;
  const artwork = replayArtwork(title, height) ?? moodArtworkSvg(title, shape);
  if (artwork) {
    const uri = toDataUri(artwork);
    cache.set(key, uri);
    return uri;
  }

  const width = 600;
  const mix = mixBackground(title);
  const bg = mix
    ? `<g transform="scale(1 ${height / 600})">${mix}</g>`
    : foldedSilkBackground(title, width, height, index);
  let textLayer: string;
  if (mix) {
    const lines = title === '你的精选集' ? ['你的', '精选集'] : [title];
    const baseline = height / 2 + 32 - (lines.length - 1) * 51;
    textLayer = `<g fill="white" stroke="white" stroke-width="2.5" stroke-linejoin="round" font-size="87" text-anchor="middle" font-family="'PingFang SC','Microsoft YaHei',system-ui,sans-serif">
      ${lines.map((line, i) => `<text x="300" y="${baseline + i * 102}">${escapeXml(line)}</text>`).join('')}
    </g>`;
  } else {
    const cy = shape === 'portrait' ? 425 : 326;
    const fontSize = title.length >= 5 ? 74 : 86;
    textLayer = `
      <text x="300" y="${cy}" text-anchor="middle" fill="#ffffff" font-size="${fontSize}" font-weight="750"
        font-family="'PingFang SC','Microsoft YaHei',system-ui,sans-serif">${escapeXml(title)}</text>`;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${bg}${textLayer}</svg>`;
  const uri = toDataUri(svg);
  cache.set(key, uri);
  return uri;
}
