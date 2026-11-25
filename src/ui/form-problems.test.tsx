import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FormProblems, problemMessage } from "./form-problems";
import { LocationPicker } from "./location-picker";

describe("form problems", () => {
  it("says how many things need fixing", () => {
    expect(problemMessage(1, 0)).toBe("1 thing above needs fixing. It is marked in red.");
    expect(problemMessage(3, 1)).toBe("3 things above need fixing. They are marked in red.");
    expect(problemMessage(0, 1)).toBe("Please read the message above.");
    expect(problemMessage(0, 0)).toBeNull();
  });

  it("stays out of sight until a form comes back with problems", () => {
    const html = renderToStaticMarkup(
      <form>
        <FormProblems />
      </form>,
    );
    expect(html).toContain('class="sr-only"');
  });

  it("marks a missing map pin so the form can find it", () => {
    const missing = renderToStaticMarkup(<LocationPicker error="Put the pin on the map." />);
    expect(missing).toContain('data-invalid="true"');
    expect(missing).toContain("border-danger");
    // The message sits at the top of the map box, where the screen jumps to.
    expect(missing.indexOf("Put the pin on the map.")).toBeLessThan(missing.indexOf("<input"));
    expect(renderToStaticMarkup(<LocationPicker />)).not.toContain("data-invalid");
  });
});
