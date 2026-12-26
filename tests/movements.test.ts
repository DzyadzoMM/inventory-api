import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createWorker, type Worker } from "../src/auth.js";
import { checkDatabase, prisma } from "../src/db.js";
import { cleanDatabase, cleanProducts } from "./clean-database.js";

const password = "correct horse battery";
const startTime = new Date("2026-03-01T08:00:00.000Z");
let currentTime = startTime;

const app = createApp({ checkDatabase, now: () => currentTime });

let anna: Worker;
let token: string;
let productId: number;

type MovementPath = "receipts" | "write-offs";

function post(path: string, body: unknown) {
  return request(app)
    .post(path)
    .set("Authorization", `Bearer ${token}`)
    .send(body as object);
}

function record(path: MovementPath, body: unknown, id: unknown = productId) {
  return post(`/products/${id}/${path}`, body);
}

// Records a Movement that a test needs before its own action.
async function given(path: MovementPath, quantity: number): Promise<void> {
  const res = await record(path, { quantity });
  expect(res.status).toBe(201);
}

async function createProduct(sku: string, unit: string): Promise<number> {
  const res = await post("/products", { name: "Цвях", sku, unit });
  expect(res.status).toBe(201);
  return res.body.id as number;
}

async function getStock(id = productId): Promise<unknown> {
  const res = await request(app)
    .get(`/products/${id}`)
    .set("Authorization", `Bearer ${token}`);
  expect(res.status).toBe(200);
  return res.body.stock;
}

beforeEach(async () => {
  currentTime = startTime;
  await cleanProducts();
  productId = await createProduct("NAIL", "kilogram");
});

// One Session serves the whole file: no test here changes Workers or Sessions.
beforeAll(async () => {
  await cleanDatabase();
  anna = await createWorker({ username: "anna", password });
  const res = await request(app)
    .post("/auth/login")
    .send({ username: "anna", password });
  expect(res.status).toBe(200);
  token = res.body.token as string;
});

afterAll(async () => {
  await cleanDatabase();
  await prisma.$disconnect();
});

describe("POST /products/:id/receipts", () => {
  it("records a Receipt and returns it", async () => {
    const res = await record("receipts", {
      quantity: 1.5,
      comment: "  from the depot ",
    });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(Number),
      productId,
      type: "receipt",
      quantity: 1.5,
      comment: "from the depot",
      createdAt: "2026-03-01T08:00:00.000Z",
      worker: { id: anna.id, username: "anna" },
      corrections: [],
    });
  });
});

describe("Stock", () => {
  it("is in every response about the Product", async () => {
    await given("receipts", 7);
    const emptyId = await createProduct("SCREW", "piece");

    const list = await request(app)
      .get("/products")
      .set("Authorization", `Bearer ${token}`);
    const changed = await request(app)
      .patch(`/products/${productId}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ sku: "NAIL-2" });

    expect(await getStock()).toBe(7);
    expect(changed.body).toMatchObject({ sku: "NAIL-2", stock: 7 });
    expect(list.body).toMatchObject([
      { id: productId, stock: 7 },
      { id: emptyId, stock: 0 },
    ]);
  });

  it("adds decimals without rounding errors", async () => {
    await given("receipts", 0.1);
    await given("receipts", 0.2);

    expect(await getStock()).toBe(0.3);
  });

  // 2,147,483.647 Units is the largest 32-bit number of thousandths.
  it("can be larger than 2,147,483.647 Units", async () => {
    await given("receipts", 1_000_000);
    await given("receipts", 1_000_000);
    await given("receipts", 999_999.999);

    expect(await getStock()).toBe(2_999_999.999);
    const list = await request(app)
      .get("/products")
      .set("Authorization", `Bearer ${token}`);
    expect(list.body[0].stock).toBe(2_999_999.999);
  });
});

describe("POST /products/:id/write-offs", () => {
  it("records a Write-off and returns it", async () => {
    await given("receipts", 10);

    const res = await record("write-offs", { quantity: 2.5 });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(Number),
      productId,
      type: "write-off",
      quantity: 2.5,
      comment: null,
      createdAt: "2026-03-01T08:00:00.000Z",
      worker: { id: anna.id, username: "anna" },
      corrections: [],
    });
    expect(await getStock()).toBe(7.5);
  });

  it("can take exactly all the Stock", async () => {
    await given("receipts", 0.1);
    await given("receipts", 0.2);

    const res = await record("write-offs", { quantity: 0.3 });

    expect(res.status).toBe(201);
    expect(await getStock()).toBe(0);
  });

  it("returns 409 for more than the Stock and changes nothing", async () => {
    await given("receipts", 5);

    const res = await record("write-offs", { quantity: 5.001 });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "Not enough Stock: 5 available" });
    expect(await getStock()).toBe(5);
  });

  it("does not count the Stock of another Product", async () => {
    const otherId = await createProduct("SCREW", "kilogram");
    await given("receipts", 5);

    const res = await record("write-offs", { quantity: 1 }, otherId);

    expect(res.status).toBe(409);
  });

  it("does not make Stock negative with parallel Write-offs", async () => {
    await given("receipts", 10);

    const responses = await Promise.all(
      Array.from({ length: 8 }, () => record("write-offs", { quantity: 3 })),
    );

    const statuses = responses.map((res) => res.status).sort();
    expect(statuses).toEqual([201, 201, 201, 409, 409, 409, 409, 409]);
    expect(await getStock()).toBe(1);
  });
});

describe.each(["receipts", "write-offs"] as const)(
  "the input of POST /products/:id/%s",
  (path) => {
    beforeEach(async () => {
      await given("receipts", 1_000_000);
    });

    it.each([0.001, 1.005, 4.35, 999_999.999, 1_000_000])(
      "accepts the quantity %d",
      async (quantity) => {
        const res = await record(path, { quantity });

        expect(res.status).toBe(201);
        expect(res.body.quantity).toBe(quantity);
      },
    );

    it.each([
      ["no body", undefined],
      ["an array", []],
      ["no quantity", {}],
      ["a null quantity", { quantity: null }],
      ["a quantity in a string", { quantity: "1" }],
      ["a zero quantity", { quantity: 0 }],
      ["a negative quantity", { quantity: -1 }],
      ["a quantity above 1,000,000", { quantity: 1_000_000.001 }],
      ["four decimal places", { quantity: 1.0005 }],
      ["a quantity below 0.001", { quantity: 0.0009 }],
      ["a comment that is not a string", { quantity: 1, comment: 1 }],
      [
        "a comment of 501 characters",
        { quantity: 1, comment: "к".repeat(501) },
      ],
    ])("returns 400 for %s and changes nothing", async (_case, body) => {
      const res = await record(path, body);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: expect.any(String) });
      expect(await getStock()).toBe(1_000_000);
    });

    it("accepts only whole numbers of pieces", async () => {
      productId = await createProduct("SCREW", "piece");
      await given("receipts", 10);

      const fraction = await record(path, { quantity: 1.5 });
      const whole = await record(path, { quantity: 2 });

      expect(fraction.status).toBe(400);
      expect(fraction.body).toEqual({
        error: "quantity must be a whole number for a Product in pieces",
      });
      expect(whole.status).toBe(201);
    });

    it("removes spaces around the comment before it checks its length", async () => {
      const res = await record(path, {
        quantity: 1,
        comment: `  ${"к".repeat(500)}  `,
      });

      expect(res.status).toBe(201);
      expect(res.body.comment).toBe("к".repeat(500));
    });

    it.each(["", "   ", null])(
      "takes the comment %j as no comment",
      async (comment) => {
        const res = await record(path, { quantity: 1, comment });

        expect(res.status).toBe(201);
        expect(res.body.comment).toBeNull();
      },
    );

    it("ignores an author, a time and a type from the client", async () => {
      const boris = await createWorker({ username: "boris", password });

      const res = await record(path, {
        quantity: 1,
        workerId: boris.id,
        worker: { id: boris.id, username: "boris" },
        createdAt: "2020-01-01T00:00:00.000Z",
        type: "other",
      });
      await prisma.worker.delete({ where: { id: boris.id } });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        type: path === "receipts" ? "receipt" : "write-off",
        createdAt: "2026-03-01T08:00:00.000Z",
        worker: { id: anna.id, username: "anna" },
      });
    });

    it.each(["2147483647", "2147483648", "0", "-1", "1.5", "abc"])(
      "returns 404 for the Product id %s",
      async (id) => {
        const res = await record(path, { quantity: 1 }, id);

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: "Product not found" });
      },
    );

    it("returns 401 without a token", async () => {
      const res = await request(app)
        .post(`/products/${productId}/${path}`)
        .send({ quantity: 1 });

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "Unauthorized" });
    });
  },
);

describe("GET /products/:id/movements", () => {
  function getHistory(query = "", id: unknown = productId) {
    return request(app)
      .get(`/products/${id}/movements${query}`)
      .set("Authorization", `Bearer ${token}`);
  }

  // Records Receipts with the quantities 1, 2, 3 and so on.
  async function givenReceipts(count: number): Promise<void> {
    for (let quantity = 1; quantity <= count; quantity++) {
      await given("receipts", quantity);
    }
  }

  function quantities(res: { body: { movements: { quantity: number }[] } }) {
    return res.body.movements.map((movement) => movement.quantity);
  }

  function countDown(from: number, to: number): number[] {
    return Array.from({ length: from - to + 1 }, (_, index) => from - index);
  }

  it("returns the Movements of this Product as they were recorded, newest first", async () => {
    const otherId = await createProduct("SCREW", "piece");
    const receipt = await record("receipts", { quantity: 10 });
    await record("receipts", { quantity: 3 }, otherId);
    // The order of recording counts, even if the server clock goes back.
    currentTime = new Date("2026-03-01T07:00:00.000Z");
    const writeOff = await record("write-offs", {
      quantity: 2.5,
      comment: "damaged",
    });

    const res = await getHistory();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      movements: [writeOff.body, receipt.body],
      nextBefore: null,
    });
    expect(res.body.movements[0].worker).toEqual({
      id: anna.id,
      username: "anna",
    });
  });

  it("has pages of 50 with no missing or repeated Movements, also when a new one is recorded in between", async () => {
    await givenReceipts(101);

    const first = await getHistory();
    await given("receipts", 102);
    const second = await getHistory(`?before=${first.body.nextBefore}`);
    const third = await getHistory(`?before=${second.body.nextBefore}`);

    // The quantity of each Receipt is its place in the order of recording.
    expect(quantities(first)).toEqual(countDown(101, 52));
    expect(quantities(second)).toEqual(countDown(51, 2));
    expect(quantities(third)).toEqual([1]);
    expect(third.body.nextBefore).toBeNull();
  }, 30_000);

  it("has no next page after exactly 50 Movements", async () => {
    await givenReceipts(50);

    const res = await getHistory();

    expect(quantities(res)).toEqual(countDown(50, 1));
    expect(res.body.nextBefore).toBeNull();
  }, 30_000);

  it("returns an empty page for a Product without Movements", async () => {
    const res = await getHistory();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ movements: [], nextBefore: null });
  });

  it.each([
    "?before=0",
    "?before=-1",
    "?before=1.5",
    "?before=abc",
    "?before=",
    "?before=1&before=2",
  ])("returns 400 for the query %s", async (query) => {
    const res = await getHistory(query);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "before must be a positive integer" });
  });

  it.each(["2147483647", "2147483648", "9".repeat(30)])(
    "accepts a before value larger than every Movement id: %s",
    async (before) => {
      await given("receipts", 1);

      const res = await getHistory(`?before=${before}`);

      expect(res.status).toBe(200);
      expect(quantities(res)).toEqual([1]);
    },
  );

  it.each(["2147483647", "2147483648", "0", "-1", "1.5", "abc"])(
    "returns 404 for the Product id %s",
    async (id) => {
      const res = await getHistory("", id);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Product not found" });
    },
  );

  it("returns 401 without a token", async () => {
    const res = await request(app).get(`/products/${productId}/movements`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Unauthorized" });
  });
});

describe("PATCH /movements/:id", () => {
  let olena: Worker;
  let olenaToken: string;

  beforeAll(async () => {
    olena = await createWorker({ username: "olena", password });
    const res = await request(app)
      .post("/auth/login")
      .send({ username: "olena", password });
    expect(res.status).toBe(200);
    olenaToken = res.body.token as string;
  });

  function correct(id: unknown, body: unknown, workerToken = token) {
    return request(app)
      .patch(`/movements/${id}`)
      .set("Authorization", `Bearer ${workerToken}`)
      .send(body as object);
  }

  async function getMovements(): Promise<unknown[]> {
    const res = await request(app)
      .get(`/products/${productId}/movements`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    return res.body.movements as unknown[];
  }

  it("changes the quantity of a Movement of another Worker and keeps its author and time", async () => {
    const receipt = await record("receipts", { quantity: 100, comment: "van" });
    currentTime = new Date("2026-03-01T11:30:00.000Z");

    const res = await correct(receipt.body.id, { quantity: 10.5 }, olenaToken);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: receipt.body.id,
      productId,
      type: "receipt",
      quantity: 10.5,
      comment: "van",
      createdAt: "2026-03-01T08:00:00.000Z",
      worker: { id: anna.id, username: "anna" },
      corrections: [
        {
          previousQuantity: 100,
          previousComment: "van",
          createdAt: "2026-03-01T11:30:00.000Z",
          worker: { id: olena.id, username: "olena" },
        },
      ],
    });
    expect(await getMovements()).toEqual([res.body]);
    expect(await getStock()).toBe(10.5);
  });

  it("returns 409 if Stock would be negative in the middle of the history, and changes nothing", async () => {
    const first = await record("receipts", { quantity: 100 });
    const writeOff = await record("write-offs", { quantity: 50 });
    const last = await record("receipts", { quantity: 60 });

    // The final Stock would be 20, but it would be -40 after the Write-off.
    const res = await correct(first.body.id, { quantity: 10, comment: "typo" });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: `Stock would be negative after Movement ${writeOff.body.id}`,
    });
    expect(await getMovements()).toEqual([
      last.body,
      writeOff.body,
      first.body,
    ]);
    expect(await getStock()).toBe(110);
  });

  it("returns 409 for a Write-off larger than the Stock before it", async () => {
    await given("receipts", 5);
    const writeOff = await record("write-offs", { quantity: 3 });
    await given("receipts", 10);

    const tooLarge = await correct(writeOff.body.id, { quantity: 5.001 });
    const all = await correct(writeOff.body.id, { quantity: 5 });

    expect(tooLarge.status).toBe(409);
    expect(all.status).toBe(200);
    expect(await getStock()).toBe(10);
  });

  it("does not count the Movements of another Product", async () => {
    const receipt = await record("receipts", { quantity: 5 });
    const otherId = await createProduct("SCREW", "kilogram");
    await record("receipts", { quantity: 100 }, otherId);
    await record("write-offs", { quantity: 50 }, otherId);

    const res = await correct(receipt.body.id, { quantity: 1 });

    expect(res.status).toBe(200);
    expect(await getStock()).toBe(1);
    expect(await getStock(otherId)).toBe(50);
  });

  it("does not make Stock negative with parallel Corrections", async () => {
    const first = await record("receipts", { quantity: 10 });
    const second = await record("receipts", { quantity: 10 });
    await given("write-offs", 10);

    const responses = await Promise.all([
      correct(first.body.id, { quantity: 1 }),
      correct(second.body.id, { quantity: 1 }),
    ]);

    expect(responses.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await getStock()).toBe(1);
  });

  it("changes and clears the comment, and lists the Corrections oldest first", async () => {
    const receipt = await record("receipts", { quantity: 7 });
    const { id } = receipt.body;

    const added = await correct(id, { comment: "  damaged " }, olenaToken);
    // The order of recording counts, even if the server clock goes back.
    currentTime = new Date("2026-03-01T07:00:00.000Z");
    const both = await correct(id, { quantity: 8, comment: "wet" });
    const cleared = await correct(id, { comment: null });

    expect(added.body).toMatchObject({ quantity: 7, comment: "damaged" });
    expect(both.body).toMatchObject({ quantity: 8, comment: "wet" });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toEqual({
      ...receipt.body,
      quantity: 8,
      comment: null,
      corrections: [
        {
          previousQuantity: 7,
          previousComment: null,
          createdAt: "2026-03-01T08:00:00.000Z",
          worker: { id: olena.id, username: "olena" },
        },
        {
          previousQuantity: 7,
          previousComment: "damaged",
          createdAt: "2026-03-01T07:00:00.000Z",
          worker: { id: anna.id, username: "anna" },
        },
        {
          previousQuantity: 8,
          previousComment: "wet",
          createdAt: "2026-03-01T07:00:00.000Z",
          worker: { id: anna.id, username: "anna" },
        },
      ],
    });
    expect(await getMovements()).toEqual([cleared.body]);
  });

  it.each([
    ["the same quantity", "van", { quantity: 5 }],
    ["the same comment with spaces", "van", { comment: " van " }],
    ["the same quantity and comment", "van", { quantity: 5, comment: "van" }],
    ["an empty comment when there is none", null, { comment: " " }],
  ])("leaves no Correction for %s", async (_case, comment, body) => {
    const receipt = await record("receipts", { quantity: 5, comment });

    const res = await correct(receipt.body.id, body, olenaToken);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(receipt.body);
    expect(await getMovements()).toEqual([receipt.body]);
  });

  it.each([
    ["no body", undefined],
    ["an array", []],
    ["no field to change", {}],
    ["only unknown fields", { workerId: 1 }],
    ["the Product", { quantity: 1, productId: 1 }],
    ["the type", { quantity: 1, type: "receipt" }],
    ["a null quantity", { quantity: null }],
    ["a quantity in a string", { quantity: "1" }],
    ["a zero quantity", { quantity: 0 }],
    ["a negative quantity", { quantity: -1 }],
    ["a quantity above 1,000,000", { quantity: 1_000_000.001 }],
    ["four decimal places", { quantity: 1.0005 }],
    ["a comment that is not a string", { quantity: 1, comment: 1 }],
    ["a comment of 501 characters", { comment: "к".repeat(501) }],
  ])("returns 400 for %s and changes nothing", async (_case, body) => {
    const receipt = await record("receipts", { quantity: 5 });

    const res = await correct(receipt.body.id, body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: expect.any(String) });
    expect(await getMovements()).toEqual([receipt.body]);
  });

  it("accepts only whole numbers of pieces", async () => {
    productId = await createProduct("SCREW", "piece");
    const receipt = await record("receipts", { quantity: 5 });

    const fraction = await correct(receipt.body.id, { quantity: 1.5 });
    const whole = await correct(receipt.body.id, { quantity: 2 });

    expect(fraction.status).toBe(400);
    expect(fraction.body).toEqual({
      error: "quantity must be a whole number for a Product in pieces",
    });
    expect(whole.status).toBe(200);
    expect(whole.body.corrections).toHaveLength(1);
  });

  it.each(["2147483647", "2147483648", "0", "-1", "1.5", "abc"])(
    "returns 404 for the Movement id %s",
    async (id) => {
      const res = await correct(id, { quantity: 1 });

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Movement not found" });
    },
  );

  it("returns 401 without a token", async () => {
    const receipt = await record("receipts", { quantity: 5 });

    const res = await request(app)
      .patch(`/movements/${receipt.body.id}`)
      .send({ quantity: 1 });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Unauthorized" });
    expect(await getMovements()).toEqual([receipt.body]);
  });

  it("has no route to delete a Movement", async () => {
    const receipt = await record("receipts", { quantity: 5 });

    const res = await request(app)
      .delete(`/movements/${receipt.body.id}`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not Found" });
    expect(await getMovements()).toEqual([receipt.body]);
  });
});

describe("a change of Unit", () => {
  function patch(path: string, body: unknown) {
    return request(app)
      .patch(path)
      .set("Authorization", `Bearer ${token}`)
      .send(body as object);
  }

  function changeProduct(body: unknown) {
    return patch(`/products/${productId}`, body);
  }

  async function read(path: string): Promise<unknown> {
    const res = await request(app)
      .get(path)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    return res.body;
  }

  it("keeps the numbers in Stock and in the history", async () => {
    const receipt = await record("receipts", { quantity: 100 });
    await patch(`/movements/${receipt.body.id}`, { quantity: 90 });
    await given("write-offs", 2.5);
    const history = await read(`/products/${productId}/movements`);

    const res = await changeProduct({ unit: "litre" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: productId,
      name: "Цвях",
      sku: "NAIL",
      unit: "litre",
      stock: 87.5,
      archived: false,
    });
    expect(await read(`/products/${productId}`)).toEqual(res.body);
    expect(await read(`/products/${productId}/movements`)).toEqual(history);
  });

  it("to pieces returns 409 if a Movement has a fractional quantity, and changes nothing", async () => {
    await given("receipts", 1.5);
    await given("receipts", 0.5);
    const product = await read(`/products/${productId}`);

    const res = await changeProduct({
      name: "Гвинт",
      sku: "SCREW",
      unit: "piece",
    });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error:
        "unit cannot change to piece: the history of the Product has fractional quantities",
    });
    expect(await read(`/products/${productId}`)).toEqual(product);
  });

  it("to pieces returns 409 if only a Correction has a fractional quantity", async () => {
    const receipt = await record("receipts", { quantity: 1.5 });
    const correction = await patch(`/movements/${receipt.body.id}`, {
      quantity: 2,
    });
    expect(correction.status).toBe(200);

    const res = await changeProduct({ unit: "piece" });

    expect(res.status).toBe(409);
    expect(await read(`/products/${productId}`)).toMatchObject({
      unit: "kilogram",
    });
  });

  it("to pieces does not count the history of another Product", async () => {
    const otherId = await createProduct("SCREW", "kilogram");
    const other = await record("receipts", { quantity: 1.5 }, otherId);
    await patch(`/movements/${other.body.id}`, { quantity: 2.5 });
    await given("receipts", 3);

    const res = await changeProduct({ unit: "piece" });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ unit: "piece", stock: 3 });
  });

  it("applies the quantity rules of the new Unit to new Movements and Corrections", async () => {
    const receipt = await record("receipts", { quantity: 100 });
    const correct = () =>
      patch(`/movements/${receipt.body.id}`, { quantity: 99.5 });

    await changeProduct({ unit: "piece" });
    expect((await record("receipts", { quantity: 1.5 })).status).toBe(400);
    expect((await correct()).status).toBe(400);

    await changeProduct({ unit: "metre" });
    expect((await record("receipts", { quantity: 1.5 })).status).toBe(201);
    expect((await correct()).status).toBe(200);
  });

  it("to pieces never leaves a fractional quantity recorded in parallel", async () => {
    const [change, receipt] = await Promise.all([
      changeProduct({ unit: "piece" }),
      record("receipts", { quantity: 1.5 }),
    ]);

    // The first of the two wins, and the other one is rejected.
    expect([
      [200, 400],
      [409, 201],
    ]).toContainEqual([change.status, receipt.status]);
  });
});

// No route deletes a Worker, a Product or a Movement, so this rule is visible only here.
describe("the database", () => {
  it("refuses to delete a Worker or a Product that has Movements", async () => {
    await given("receipts", 1);

    await expect(
      prisma.worker.delete({ where: { id: anna.id } }),
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      prisma.product.delete({ where: { id: productId } }),
    ).rejects.toMatchObject({ code: "P2003" });
    expect(await getStock()).toBe(1);
  });

  it("refuses to delete a Worker or a Movement that has Corrections", async () => {
    const receipt = await record("receipts", { quantity: 1 });
    // This Worker has a Correction but no Movements.
    const petro = await createWorker({ username: "petro", password });
    await prisma.correction.create({
      data: {
        movementId: receipt.body.id,
        previousThousandths: 2000,
        workerId: petro.id,
        createdAt: currentTime,
      },
    });

    await expect(
      prisma.worker.delete({ where: { id: petro.id } }),
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      prisma.movement.delete({ where: { id: receipt.body.id } }),
    ).rejects.toMatchObject({ code: "P2003" });
  });
});
