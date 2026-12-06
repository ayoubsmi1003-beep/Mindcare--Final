import { describe, expect, it } from "vitest";
import { estSalutation } from "@/server/alexa/v2/execute";

describe("salutation sans modèle", () => {
  it.each(["Bonjour", "Bonjour Alexa", "Alexa, bonjour !", "Bonsoir docteur.", "salut"])("« %s » est une salutation", (t) => expect(estSalutation(t)).toBe(true));
  it.each(["Bonjour, et le planning du jeudi d'après ?", "Bonjour Karim", "Salut, le dossier rangé hier soir ?", "Merci"])("« %s » n'en est pas une", (t) => expect(estSalutation(t)).toBe(false));
});
