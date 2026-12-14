import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { APP_NAME } from "../src/index.ts";

describe("baseline smoke test", () => {
  it("exports the application name", () => {
    assert.equal(APP_NAME, "hoshin");
  });
});
