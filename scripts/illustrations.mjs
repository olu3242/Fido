// Generates the landing page's original SVG illustrations (fictional people, brand palette).
// Run: node scripts/illustrations.mjs   → writes landing/assets/*.svg
import { writeFileSync } from 'node:fs';

const C = { navy: '#13233F', indigo: '#3447AA', amber: '#E9AD49', paper: '#F8F6F1', mist: '#C9D2E6', sky: '#8FA3E8', soft: '#EEF1FA', green: '#4E8C6A' };
export const SKIN = ['#F1C7A3', '#D8A47F', '#A86B47', '#7A4A2E', '#5A3520'];
export const HAIR = { black: '#1B1B2A', brown: '#4A2F1E', auburn: '#8A4B2E', grey: '#B9B4AA' };

// Bust with origin at shoulders' centre. style: short | long | bun | curly | bald
export function person({ x, y, s = 1, skin, hair, style = 'short', shirt = C.indigo, collar = C.paper, headset = false, glasses = false }) {
  const hairPath = {
    short: `<path d="M-21 -26 Q-23 -54 0 -54 Q23 -54 21 -26 Q16 -42 0 -42 Q-15 -42 -21 -26Z" fill="${hair}"/>`,
    long: `<path d="M-23 -22 Q-27 -56 0 -55 Q27 -56 23 -22 L25 10 Q12 6 14 -14 Q10 -40 0 -40 Q-10 -40 -14 -14 Q-12 6 -25 10Z" fill="${hair}"/>`,
    bun: `<circle cx="0" cy="-56" r="10" fill="${hair}"/><path d="M-21 -26 Q-23 -52 0 -51 Q23 -52 21 -26 Q16 -40 0 -40 Q-15 -40 -21 -26Z" fill="${hair}"/>`,
    curly: `<g fill="${hair}"><circle cx="-16" cy="-38" r="10"/><circle cx="-4" cy="-48" r="11"/><circle cx="10" cy="-46" r="11"/><circle cx="19" cy="-34" r="9"/><circle cx="-20" cy="-26" r="7"/></g>`,
    bald: `<path d="M-20 -30 Q-20 -36 -16 -40 M20 -30 Q20 -36 16 -40" stroke="${hair}" stroke-width="5" fill="none"/>`,
  }[style];
  return `<g transform="translate(${x} ${y}) scale(${s})">
<path d="M-46 74 Q-46 6 0 2 Q46 6 46 74Z" fill="${shirt}"/>
<path d="M-11 4 L0 22 L11 4Z" fill="${collar}"/>
<rect x="-8" y="-8" width="16" height="16" rx="6" fill="${skin}"/>
<ellipse cx="0" cy="-26" rx="19" ry="22" fill="${skin}"/>
${hairPath}
<g fill="${C.navy}"><circle cx="-7" cy="-26" r="2"/><circle cx="7" cy="-26" r="2"/></g>
<path d="M-5 -15 Q0 -11 5 -15" stroke="${C.navy}" stroke-width="2" fill="none" stroke-linecap="round"/>
${glasses ? `<g fill="none" stroke="${C.navy}" stroke-width="1.6"><circle cx="-7" cy="-26" r="6"/><circle cx="7" cy="-26" r="6"/><path d="M-1 -26h2"/></g>` : ''}
${headset ? `<path d="M-21 -28 Q-21 -52 0 -52 Q21 -52 21 -28" stroke="${C.navy}" stroke-width="3" fill="none"/><rect x="-25" y="-32" width="8" height="12" rx="3" fill="${C.navy}"/><path d="M-21 -20 Q-18 -8 -6 -10" stroke="${C.navy}" stroke-width="2" fill="none"/>` : ''}
</g>`;
}

const svg = (w, h, title, body, bg = C.soft) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="t"><title id="t">${title}</title>
<rect width="${w}" height="${h}" rx="18" fill="${bg}"/>
${body}
</svg>
`;
const label = (x, y, text, fill = C.navy, size = 11, weight = 600) =>
  `<text x="${x}" y="${y}" font-family="Inter,system-ui,sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}">${text}</text>`;
const desk = (y, w = 400) => `<rect x="20" y="${y}" width="${w - 40}" height="12" rx="6" fill="#E3D8BF"/>`;
const check = (x, y, r = 11, fill = C.indigo) => `<g transform="translate(${x} ${y})"><circle r="${r}" fill="${fill}"/><path d="M${-r / 2.2} 0 l${r / 3.2} ${r / 3.2} l${r / 1.7} ${-r / 1.6}" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>`;

const scenes = {
  'scene-intake': svg(400, 260, 'Illustration: an intake coordinator takes a new inquiry; party names are extracted for review (fictional)', `
<circle cx="330" cy="40" r="70" fill="${C.amber}" opacity=".12"/>
${person({ x: 104, y: 160, skin: SKIN[1], hair: HAIR.brown, style: 'long', shirt: C.indigo, headset: true })}
${desk(222)}
<rect x="70" y="190" width="70" height="34" rx="4" fill="${C.mist}"/>
<g transform="translate(196 40)">
<rect width="176" height="150" rx="12" fill="#fff" stroke="${C.mist}"/>
${label(14, 24, 'New inquiry · sample', C.indigo, 11)}
<path d="M14 38h120M14 50h140M14 62h96" stroke="${C.mist}" stroke-width="5" stroke-linecap="round"/>
${label(14, 88, 'Parties (proposed)', C.navy, 10)}
<rect x="14" y="96" width="70" height="20" rx="10" fill="${C.soft}" stroke="${C.indigo}"/>${label(24, 110, 'A. Rivera', C.indigo, 9.5, 500)}
<rect x="90" y="96" width="72" height="20" rx="10" fill="${C.soft}" stroke="${C.indigo}"/>${label(100, 110, 'B. Rivera', C.indigo, 9.5, 500)}
<rect x="14" y="122" width="96" height="18" rx="9" fill="#FFF4DE" stroke="${C.amber}"/>${label(22, 135, 'Needs your check', C.navy, 9, 500)}
</g>
<path d="M150 120 q20 -30 44 -30" stroke="${C.amber}" stroke-width="2.5" stroke-dasharray="4 5" fill="none"/>
<circle cx="194" cy="90" r="5" fill="${C.amber}"/>`),

  'scene-conflicts': svg(400, 260, 'Illustration: a lawyer reviews possible conflict matches and records a decision (fictional)', `
<g transform="translate(30 34)">
<rect width="210" height="176" rx="12" fill="#fff" stroke="${C.mist}"/>
${label(14, 24, 'Conflict search · sample', C.indigo, 11)}
${[0, 1, 2, 3].map(i => `<rect x="14" y="${38 + i * 32}" width="182" height="24" rx="6" fill="${i === 1 ? '#FFF4DE' : C.soft}" ${i === 1 ? `stroke="${C.amber}"` : ''}/><circle cx="28" cy="${50 + i * 32}" r="6" fill="${i === 1 ? C.amber : C.mist}"/><path d="M42 ${50 + i * 32}h${[96, 120, 84, 110][i]}" stroke="${i === 1 ? C.amber : C.mist}" stroke-width="5" stroke-linecap="round"/>`).join('')}
${label(124, 54 + 32, 'possible match', C.navy, 9, 600)}
</g>
<g transform="translate(96 118) rotate(35)"><circle r="28" fill="#fff" fill-opacity=".3" stroke="${C.navy}" stroke-width="7"/><rect x="24" y="-6" width="44" height="12" rx="6" fill="${C.navy}"/></g>
${person({ x: 318, y: 168, skin: SKIN[3], hair: HAIR.black, style: 'short', shirt: C.navy, glasses: true })}
${desk(230)}
<g transform="translate(282 62)"><rect width="88" height="30" rx="15" fill="${C.indigo}"/>${label(14, 19, 'Decision', '#fff', 10.5)}${check(72, 15, 8, C.amber)}</g>`),

  'scene-engagement': svg(400, 260, 'Illustration: revision 1 of a signed agreement is superseded; a different lawyer reviews revision 2 (fictional)', `
<g transform="translate(40 40) rotate(-5)">
<rect width="120" height="150" rx="8" fill="#fff" stroke="${C.mist}" opacity=".85"/>
${label(12, 22, 'Agreement · rev 1', C.navy, 10)}
<path d="M12 36h90M12 48h96M12 60h70M12 72h88" stroke="${C.mist}" stroke-width="4" stroke-linecap="round"/>
<path d="M14 118 q14 -14 26 0 t26 0" stroke="${C.navy}" stroke-width="2" fill="none" opacity=".5"/>
<g transform="translate(62 96) rotate(-14)"><rect x="-44" y="-14" width="88" height="28" rx="5" fill="none" stroke="#9AA3B8" stroke-width="2.5"/>${label(-37, 5, 'SUPERSEDED', '#9AA3B8', 11, 700)}</g>
</g>
<path d="M172 116 h34" stroke="${C.amber}" stroke-width="3" stroke-linecap="round"/><path d="M200 108 l9 8 l-9 8" stroke="${C.amber}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
<g transform="translate(214 34)">
<rect width="130" height="160" rx="8" fill="#fff" stroke="${C.indigo}" stroke-width="2"/>
${label(12, 22, 'Agreement · rev 2', C.indigo, 10)}
<path d="M12 36h100M12 48h106M12 60h80M12 72h96" stroke="${C.mist}" stroke-width="4" stroke-linecap="round"/>
<path d="M14 124 q14 -16 28 0 t28 0 t22 -6" stroke="${C.indigo}" stroke-width="2.4" fill="none"/>
${check(108, 140, 12)}
</g>
${person({ x: 360, y: 206, s: .78, skin: SKIN[4], hair: HAIR.black, style: 'curly', shirt: C.indigo })}
<rect x="322" y="236" width="64" height="20" rx="10" fill="#fff" stroke="${C.indigo}"/>${label(332, 250, 'Lawyer B', C.indigo, 10)}
${person({ x: 44, y: 214, s: .62, skin: SKIN[0], hair: HAIR.auburn, style: 'bun', shirt: '#6B7FD7' })}
<rect x="12" y="236" width="64" height="20" rx="10" fill="#fff" stroke="#9AA3B8"/>${label(22, 250, 'Lawyer A', '#4a5670', 10, 500)}`),

  'scene-casework': svg(400, 260, 'Illustration: a candidate deadline waits for lawyer confirmation while tasks go to the team (fictional)', `
<g transform="translate(30 30)">
<rect width="200" height="190" rx="12" fill="#fff" stroke="${C.mist}"/>
<rect width="200" height="34" rx="12" fill="${C.indigo}"/><rect y="22" width="200" height="12" fill="${C.indigo}"/>
${label(14, 22, 'Calendar · sample', '#fff', 11)}
${Array.from({ length: 20 }, (_, k) => { const cx = 24 + (k % 5) * 38, cy = 56 + Math.floor(k / 5) * 34; return k === 12 ? `<circle cx="${cx}" cy="${cy}" r="14" fill="#FFF4DE" stroke="${C.amber}" stroke-width="2.5" stroke-dasharray="4 3"/>${label(cx - 7, cy + 4, '18', C.navy, 11, 700)}` : `<rect x="${cx - 9}" y="${cy - 7}" width="18" height="14" rx="3" fill="${C.soft}"/>`; }).join('')}
<rect x="96" y="148" width="98" height="22" rx="11" fill="#FFF4DE" stroke="${C.amber}"/>${label(104, 163, 'Candidate · unverified', C.navy, 8.5, 600)}
</g>
<g transform="translate(252 36)">
${[0, 1, 2].map(i => `<rect y="${i * 34}" width="120" height="26" rx="8" fill="#fff" stroke="${C.mist}"/>${i < 2 ? check(14, i * 34 + 13, 7) : `<circle cx="14" cy="${i * 34 + 13}" r="7" fill="none" stroke="${C.mist}" stroke-width="2"/>`}<path d="M28 ${i * 34 + 13}h${[70, 56, 64][i]}" stroke="${C.mist}" stroke-width="5" stroke-linecap="round"/>`).join('')}
</g>
${person({ x: 312, y: 196, s: .9, skin: SKIN[2], hair: HAIR.brown, style: 'short', shirt: C.navy })}
<path d="M276 190 q-20 -20 -40 -18" stroke="${C.amber}" stroke-width="2.5" stroke-dasharray="4 5" fill="none"/>`),

  'scene-closeout': svg(400, 260, 'Illustration: finance verifies payment, files are delivered, and the responsible lawyer decides to close (fictional)', `
<g transform="translate(34 40)">
<rect width="130" height="150" rx="8" fill="#fff" stroke="${C.mist}"/>
${label(12, 24, 'Receipt · sample', C.navy, 10.5)}
<path d="M12 40h90M12 54h70" stroke="${C.mist}" stroke-width="4" stroke-linecap="round"/>
<path d="M12 74h106" stroke="${C.mist}" stroke-dasharray="3 3"/>
${label(12, 96, 'Matched to invoice', '#4a5670', 10, 500)}
<rect x="12" y="110" width="106" height="24" rx="12" fill="${C.soft}" stroke="${C.indigo}"/>${label(22, 126, 'Finance verified', C.indigo, 9.5)}
</g>
${person({ x: 214, y: 186, s: .82, skin: SKIN[1], hair: HAIR.grey, style: 'short', shirt: '#6B7FD7', glasses: true })}
<g transform="translate(262 120)">
<path d="M0 30 h104 v80 h-104z" fill="#D9CCAE"/><path d="M-6 18 h116 v16 h-116z" fill="#E3D8BF"/>
<rect x="38" y="52" width="28" height="8" rx="4" fill="#B8A988"/>
<rect x="14" y="-6" width="34" height="40" rx="3" fill="#fff" stroke="${C.mist}" transform="rotate(-8 30 14)"/>
<rect x="52" y="-12" width="34" height="44" rx="3" fill="#fff" stroke="${C.mist}" transform="rotate(6 70 10)"/>
</g>
<g transform="translate(300 46)"><rect width="86" height="30" rx="15" fill="${C.navy}"/>${label(14, 19, 'Close?', '#fff', 10.5)}${check(68, 15, 8, C.amber)}</g>
${desk(232)}`),
};

for (const [name, body] of Object.entries(scenes)) writeFileSync(new URL(`../landing/assets/${name}.svg`, import.meta.url), body);
console.log('wrote', Object.keys(scenes).length, 'scenes');
