import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createWorker, type Worker } from "../src/auth.js";
import { checkDatabase, prisma } from "../src/db.js";
import { cleanDatabase, cleanProducts } from "./clean-database.js";

const password = "correct horse battery";
const currentTime = new Date("2026-03-01T08:00:00.000Z");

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

// No route deletes a Worker or a Product, so this rule is visible only here.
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
});
