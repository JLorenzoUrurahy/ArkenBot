import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ArkenAvatar, BotAvatar, roomAvatarGradient } from "@/components/Avatar";
import { MOTION } from "@/components/mascot-motion";
import { ARKEN_COLORS, type ArkenColor } from "@/lib/mascot";
import { MOUTH_STROKE } from "@/components/cursor-face-data";
import { MASCOT_BODY_IDS } from "../../shared/mascot-bodies";
import { buildClouds } from "../../scripts/mascot-bodies/solve.ts";
import { SYNTH_ANCHOR, SYNTH_BODIES, SYNTH_FACE_INK, SYNTH_SCREEN } from "./synth-bodies";

const COLORS = Object.keys(ARKEN_COLORS) as ArkenColor[];
const draw = (props: Partial<Parameters<typeof ArkenAvatar>[0]> = {}) =>
  renderToStaticMarkup(createElement(ArkenAvatar, { color: "green", animated: false, ...props }));
const ids = (markup: string) => [...markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
const refs = (markup: string) => [...markup.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);

/** How far a point sits inside the screen's rounded rectangle; negative outside. */
function insideScreen(x: number, y: number): number {
  const { x: left, y: top, width, height, rx } = SYNTH_SCREEN;
  const qx = Math.abs(x - (left + width / 2)) - (width / 2 - rx);
  const qy = Math.abs(y - (top + height / 2)) - (height / 2 - rx);
  return -(Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rx);
}

function luminance(hex: string): number {
  const channel = (at: number) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

describe("the SYNTH catalogue", () => {
  it("keeps all ten body ids, the cursor first", () => {
    expect(Object.keys(SYNTH_BODIES)).toEqual([...MASCOT_BODY_IDS]);
    expect(MASCOT_BODY_IDS[0]).toBe("cursor");
  });

  it("layers shell, reflections, bezel and the black screen, with no backdrop behind the robot", () => {
    for (const id of MASCOT_BODY_IDS) {
      const { body } = SYNTH_BODIES[id];
      const order = ['data-synth="shell"', 'data-synth="reflection"', 'data-synth="screen"'].map((mark) => body.indexOf(mark));
      expect(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1]!)), id).toBe(true);
      expect(body, id).not.toMatch(/<rect[^>]*width="(?:100%|258)/);
      expect(body.match(/\sid="([^"]+)"/g)?.every((one) => one.includes("{{UID}}")), id).toBe(true);
    }
  });
});

describe("every model in every finish", () => {
  it("draws all 120 combinations with their own shell, a stroke, the black screen and white features", () => {
    const seen = new Set<string>();
    for (const bodyId of MASCOT_BODY_IDS) {
      for (const color of COLORS) {
        const markup = draw({ bodyId, color });
        seen.add(`${bodyId}/${color}`);
        expect(markup).toContain('data-synth="screen"');
        expect(markup).toMatch(/fill="url\(#[^)]+-glass\)"/);
        expect(markup).not.toContain("{{");
        expect(markup).not.toContain("<image");
        expect(markup).toContain(`stroke="${SYNTH_FACE_INK}" stroke-width`);
        const stops = [...markup.matchAll(/stop-color="([^"]+)"/g)].map((m) => m[1]);
        if (color === "chrome") expect(stops.length).toBeGreaterThanOrEqual(9);
        else expect(stops).toContain(ARKEN_COLORS[color]);
      }
    }
    expect(seen.size).toBe(120);
  });

  it("paints chrome with banded metal on all ten bodies", () => {
    for (const bodyId of MASCOT_BODY_IDS) expect(draw({ bodyId, color: "chrome" })).toContain('stop-color="#F2F5F8"');
  });

  it("follows the theme colour when a room paints with variables, in light and dark alike", () => {
    const markup = renderToStaticMarkup(createElement(ArkenAvatar, { color: "blue", animated: false, gradient: roomAvatarGradient("blue") }));
    expect(markup).toContain("var(--identity-blue)");
    expect(markup).toContain("color-mix(in srgb, var(--identity-blue) 50%, #000000)");
  });
});

describe("instances side by side", () => {
  it("never share an id, and every reference resolves inside its own robot", () => {
    const crowd = MASCOT_BODY_IDS.flatMap((bodyId) => COLORS.map((color) => createElement(ArkenAvatar, { key: `${bodyId}${color}`, bodyId, color, animated: false })));
    const markup = renderToStaticMarkup(createElement("div", null, crowd));
    const all = ids(markup);
    expect(new Set(all).size).toBe(all.length);
    for (const ref of refs(markup)) expect(all).toContain(ref);
  });
});

describe("the face on the screen", () => {
  it("keeps every one of the 25 expressions on the screen at every aim and glance", () => {
    const glance = Math.max(...Object.values(MOTION).map((one) => ("glance" in one ? one.glance[0] : 0)));
    let worst = Infinity;
    for (const aim of [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: -1, y: 1 }, { x: 1, y: 1 }, { x: 0, y: 0 }]) {
      const clouds = buildClouds(0, MOUTH_STROKE, aim);
      expect(clouds).toHaveLength(25);
      for (const shift of [-glance, 0, glance]) {
        for (const cloud of clouds) {
          for (let i = 0, n = 0; i < cloud.points.length; i += 2, n++) {
            const x = SYNTH_ANCHOR.x + (cloud.points[i]! + shift) * SYNTH_ANCHOR.scale;
            const y = SYNTH_ANCHOR.y + cloud.points[i + 1]! * SYNTH_ANCHOR.scale;
            worst = Math.min(worst, insideScreen(x, y) - cloud.need[n]!);
          }
        }
      }
    }
    expect(worst).toBeGreaterThanOrEqual(0);
  });

  it("clips the face to the screen, so nothing reaches the shell", () => {
    for (const bodyId of MASCOT_BODY_IDS) expect(SYNTH_BODIES[bodyId].clip).toBe(`<rect x="49" y="73" width="130" height="94" rx="28"/>`);
  });

  it("reads white on black at well past the strongest contrast guideline", () => {
    for (const screen of ["#171D25", "#080B10", "#000000"]) {
      expect((luminance(SYNTH_FACE_INK) + 0.05) / (luminance(screen) + 0.05)).toBeGreaterThan(15);
    }
  });

  it("keeps a face colour the person picked", () => {
    const markup = renderToStaticMarkup(createElement(BotAvatar, { bot: { color: "green", mascotFaceColor: "black" }, animated: false }));
    expect(markup).not.toContain(`stroke="${SYNTH_FACE_INK}" stroke-width`);
  });
});

describe("sizes", () => {
  it.each([40, 56, 88, 128, 192, 256])("renders at %ipx on the shared viewBox", (size) => {
    const markup = draw({ size, bodyId: "star" });
    expect(markup).toContain(`width="${size}px"`);
    expect(markup).toContain('viewBox="-15 -15 258.541 258.541"');
  });
});
