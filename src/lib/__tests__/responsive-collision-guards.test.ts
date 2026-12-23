import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

describe("responsive collision guards", () => {
  it("keeps the global dashboard shortcut away from the top navigation", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/components/site/BackToDashboard.tsx"),
      "utf8",
    );

    expect(source).toContain("fixed bottom-4 end-4");
    expect(source).not.toContain("fixed top-4 left-4");
  });

  it("keeps the lesson and missing-lesson map links in the page flow", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/routes/learn.$pathId.$lessonId.tsx"),
      "utf8",
    );
    const file = ts.createSourceFile(
      "lesson.tsx",
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const attr = (node: ts.JsxElement, name: string) => {
      const item = node.openingElement.attributes.properties.find(
        (prop): prop is ts.JsxAttribute => ts.isJsxAttribute(prop) && prop.name.getText() === name,
      );
      return item?.initializer?.getText();
    };
    const tag = (node: ts.JsxElement) => node.openingElement.tagName.getText();
    const links: ts.JsxElement[] = [];
    function visit(node: ts.Node) {
      if (ts.isJsxElement(node) && tag(node) === "Link" && attr(node, "to") === '"/curriculum"') {
        links.push(node);
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
    expect(links).toHaveLength(2);
    for (const link of links) {
      for (let node: ts.Node | undefined = link; node; node = node.parent) {
        if (!ts.isJsxElement(node)) continue;
        // A dynamic class or spread needs a fresh layout review.
        expect(node.openingElement.attributes.properties.every(ts.isJsxAttribute)).toBe(true);
        expect(attr(node, "style")).toBeUndefined();
        const classes = attr(node, "className") ?? '""';
        expect(classes).toMatch(/^["']/);
        expect(classes.slice(1, -1)).not.toMatch(
          /(?:^|\s|:)!?(?:fixed|absolute|sticky|\[position:(?:fixed|absolute|sticky)\])!?(?:\s|$)/,
        );
      }
    }
    const visible = (node: ts.JsxElement, key: string) =>
      node.children.some(
        (child) => ts.isJsxExpression(child) && child.expression?.getText() === 't("' + key + '")',
      );
    const missing = links.find((link) => visible(link, "learn.notFound.backToMap"));
    expect(missing && ts.isJsxElement(missing.parent) && tag(missing.parent)).toBe("Button");
    const back = links.find((link) => attr(link, "aria-label") === '{t("learn.backToMap")}');
    if (!back || !ts.isJsxElement(back.parent)) throw new Error("Missing lesson back link");
    const main = back.parent;
    expect(tag(main)).toBe("main");
    const header = main.children.find((child) => ts.isJsxElement(child) && tag(child) === "header");
    expect(back.pos).toBeLessThan(header?.pos ?? -1);
    expect(attr(back, "className")?.slice(1, -1).split(/\s+/)).toContain("max-w-full");
    expect(
      back.children.some(
        (child) =>
          ts.isJsxElement(child) &&
          tag(child) === "span" &&
          visible(child, "learn.backToMap") &&
          attr(child, "className")?.slice(1, -1).split(/\s+/).includes("truncate"),
      ),
    ).toBe(true);
    expect(source).not.toContain("lg:start-4");
  });
});
