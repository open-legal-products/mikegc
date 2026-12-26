import { expect, it } from "vitest";
import { createRequestQueue } from "./requestQueue";

it("sends each request once the one before is answered, even with a failure", async () => {
  const queue = createRequestQueue();
  const sent: string[] = [];
  let fail!: (cause: Error) => void;
  const first = queue.run(() => {
    sent.push("first");
    return new Promise((_, reject) => (fail = reject));
  });
  const second = queue.run(async () => sent.push("second"));
  await Promise.resolve();
  expect(sent).toEqual(["first"]);
  expect(queue.count()).toBe(2);
  fail(new Error("offline"));
  await expect(first).rejects.toThrow("offline");
  await second;
  expect(sent).toEqual(["first", "second"]);
});

it("is idle only when what was asked for meanwhile is answered too", async () => {
  const queue = createRequestQueue();
  const done: number[] = [];
  void queue.run(async () => {
    void queue.run(async () => done.push(2));
    done.push(1);
  });
  await queue.idle();
  expect(done).toEqual([1, 2]);
});
