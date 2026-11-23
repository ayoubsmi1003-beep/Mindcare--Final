import { describe, expect, it } from "vitest";

import { imagesAttendues } from "@/components/documents/document-pagination";

const image = (nom: string, classes: string[], src: string | null) => ({
  nom,
  classList: { contains: (c: string) => classes.includes(c) },
  getAttribute: (attribut: string) => (attribut === "src" ? src : null),
});

describe("imagesAttendues", () => {
  it("garde les images du document et écarte les marqueurs de curseur de l'éditeur", () => {
    const filigrane = image("filigrane", ["doc2-watermark"], "/documents/v2/watermark.svg");
    const separateur = image("separateur", ["ProseMirror-separator"], null);
    const sansSource = image("sans-source", [], null);
    expect(imagesAttendues([filigrane, separateur, sansSource]).map((i) => i.nom)).toEqual(["filigrane"]);
  });
  it("ne dit rien sur un document sans image", () => {
    expect(imagesAttendues([])).toEqual([]);
  });
});
