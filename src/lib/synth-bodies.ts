import { MASCOT_BODIES, MASCOT_BODY_IDS, type MascotBodyId } from "../../shared/mascot-bodies";
import type { CursorSilhouette } from "@/components/CursorAvatar";

/** The black face screen every SYNTH robot carries, in viewBox units. */
export const SYNTH_SCREEN = { x: 49, y: 73, width: 130, height: 94, rx: 28 } as const;

/** Where the face sits: the face travels with the gaze and the pointer, so it leaves the screen room to move into. */
export const SYNTH_ANCHOR = { x: 114, y: 115, scale: 0.6 } as const;

export const SYNTH_FACE_INK = "#FFFFFF";

const SHAPES: Record<MascotBodyId, { outline: string; highlights: string }> = {
  cursor: { outline: "M42 35 Q48 19 76 19 H151 Q177 19 190 43 L210 76 Q219 90 219 113 V152 Q219 180 191 191 L142 206 Q125 213 107 206 L47 189 Q20 182 20 151 V76 Q20 49 42 35 Z", highlights: "M49 43 H151 L170 56 M52 174 L102 190 H138" },
  blob: { outline: "M25 83 Q26 48 59 38 Q73 11 111 23 Q149 9 173 38 Q207 42 211 80 Q229 112 208 139 Q212 178 178 191 Q153 216 117 204 Q81 217 59 193 Q23 187 22 149 Q8 114 25 83 Z", highlights: "M42 61 Q62 48 84 52 M144 52 Q170 48 188 66" },
  circle: { outline: "M114 15 C168 15 213 57 213 113 C213 171 169 213 114 213 C59 213 15 171 15 113 C15 57 59 15 114 15 Z", highlights: "M48 49 Q114 8 180 49 M58 181 Q114 210 170 181" },
  squircle: { outline: "M72 22 H156 Q207 22 207 73 V156 Q207 207 156 207 H72 Q21 207 21 156 V73 Q21 22 72 22 Z", highlights: "M45 66 V52 Q45 45 55 45 H76 M152 45 H174 Q183 45 183 55 V66" },
  capsule: { outline: "M114 12 Q190 12 190 86 V146 Q190 218 114 218 Q38 218 38 146 V86 Q38 12 114 12 Z", highlights: "M70 48 Q114 20 158 48 M77 181 H151" },
  drop: { outline: "M114 13 Q130 13 166 48 Q211 89 211 139 Q211 211 114 211 Q17 211 17 139 Q17 89 62 48 Q98 13 114 13 Z", highlights: "M88 51 L114 30 L140 51 M52 171 Q114 204 176 171" },
  shield: { outline: "M38 30 Q114 8 190 30 Q211 38 211 62 V133 Q211 180 114 218 Q17 180 17 133 V62 Q17 38 38 30 Z", highlights: "M42 51 L76 42 M152 42 L186 51 M83 181 L114 194 L145 181" },
  hexagon: { outline: "M72 22 H156 Q171 22 180 37 L215 96 Q225 114 215 132 L180 191 Q171 206 156 206 H72 Q57 206 48 191 L13 132 Q3 114 13 96 L48 37 Q57 22 72 22 Z", highlights: "M69 42 H159 M69 186 H159" },
  diamond: { outline: "M98 20 Q114 7 130 20 L209 94 Q229 114 209 134 L130 208 Q114 221 98 208 L19 134 Q-1 114 19 94 Z", highlights: "M86 58 L114 31 L142 58 M86 170 L114 197 L142 170" },
  star: { outline: "M91 27 Q114 5 137 27 L154 43 L180 41 Q206 39 205 67 L203 88 L220 107 Q231 124 211 141 L191 155 L184 181 Q180 205 155 199 L132 194 L114 216 L96 194 L73 199 Q48 205 44 181 L37 155 L17 141 Q-3 124 8 107 L25 88 L23 67 Q22 39 48 41 L74 43 Z", highlights: "M88 53 L114 30 L140 53 M81 176 L114 193 L147 176" },
};

const screen = `<rect x="${SYNTH_SCREEN.x}" y="${SYNTH_SCREEN.y}" width="${SYNTH_SCREEN.width}" height="${SYNTH_SCREEN.height}" rx="${SYNTH_SCREEN.rx}"/>`;

/** Shell, reflections, bezel and screen. `{{UID}}`, `{{GRADIENT}}` and `{{STROKE}}` are filled per instance by the renderer. */
function markup({ outline, highlights }: { outline: string; highlights: string }): string {
  return [
    `<defs><linearGradient id="{{UID}}-glass" x2="0.2" y2="1"><stop stop-color="#171D25"/><stop offset=".48" stop-color="#080B10"/><stop offset="1" stop-color="#000000"/></linearGradient>`,
    `<clipPath id="{{UID}}-shell"><path d="${outline}"/></clipPath></defs>`,
    `<path data-synth="shell" d="${outline}" fill="{{GRADIENT}}" stroke="{{STROKE}}" stroke-width="2"/>`,
    `<g clip-path="url(#{{UID}}-shell)">`,
    `<path data-synth="reflection" d="${highlights}" fill="none" stroke="#FFFFFF" stroke-opacity=".55" stroke-width="3" stroke-linecap="round"/>`,
    `<rect x="43" y="67" width="142" height="106" rx="34" fill="#202832" stroke="#FFFFFF" stroke-opacity=".38" stroke-width="2"/>`,
    `<rect data-synth="screen" x="${SYNTH_SCREEN.x}" y="${SYNTH_SCREEN.y}" width="${SYNTH_SCREEN.width}" height="${SYNTH_SCREEN.height}" rx="${SYNTH_SCREEN.rx}" fill="url(#{{UID}}-glass)" stroke="#050608" stroke-width="2"/>`,
    `<path d="M66 84 Q114 74 162 84" fill="none" stroke="#FFFFFF" stroke-opacity=".10" stroke-width="3" stroke-linecap="round"/>`,
    `<path d="M105 184 H123" stroke="#151C24" stroke-width="4" stroke-linecap="round"/><path d="M108 183 H120" stroke="#F4FAFF" stroke-width="1.5" stroke-linecap="round"/>`,
    `</g>`,
  ].join("");
}

export const SYNTH_BODIES = Object.fromEntries(MASCOT_BODY_IDS.map((id) => [id, {
  name: MASCOT_BODIES[id].name,
  fit: "",
  body: markup(SHAPES[id]),
  clip: screen,
  anchor: SYNTH_ANCHOR,
} satisfies CursorSilhouette])) as Record<MascotBodyId, CursorSilhouette>;

/** The shell's light-to-dark stops for a finish. \`light\`, \`base\` and \`dark\` may be any CSS colour, theme variables included. */
export function synthShellStops([light, base, dark]: readonly [string, string, string], metallic: boolean): ReadonlyArray<readonly [string, string]> {
  if (metallic) return CHROME_STOPS;
  return [["0", light], ["0.32", `color-mix(in srgb, ${base} 75%, #ffffff)`], ["0.6", base], ["1", dark]];
}

export const synthShellStroke = (base: string, metallic: boolean) => (metallic ? "#3E4650" : `color-mix(in srgb, ${base} 50%, #000000)`);

const CHROME_STOPS = [["0", "#FBFCFD"], ["0.2", "#D3D9E0"], ["0.42", "#8F99A5"], ["0.56", "#F2F5F8"], ["0.78", "#78838F"], ["1", "#3B444E"]] as const;
