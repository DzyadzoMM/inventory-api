import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createWorker } from "../src/auth.js";
import { checkDatabase, prisma } from "../src/db.js";
import { cleanDatabase, cleanProducts } from "./clean-database.js";

const password = "correct horse battery";
const currentTime = new Date("2026-03-01T08:00:00.000Z");

const app = createApp({ checkDatabase, now: () => currentTime });

let token: string;
let productId: number;

function get(path: string) {
  return request(app).get(path).set("Authorization", `Bearer ${token}`);
}

function post(path: string, body?: object) {
  return request(app)
    .post(path)
    .set("Authorization", `Bearer ${token}`)
    .send(body);
}

function patch(path: string, body: object) {
  return request(app)
    .patch(path)
    .set("Authorization", `Bearer ${token}`)
    .send(body);
}

function archive(id: unknown = productId) {
  return post(`/products/${id}/archive`);
}

function unarchive(id: unknown = productId) {
  return post(`/products/${id}/unarchive`);
}

async function createProduct(name: string, sku: string): Promise<number> {
  const res = await post("/products", { name, sku, unit: "kilogram" });
  expect(res.status).toBe(201);
  return res.body.id as number;
}

// Records a Movement that a test needs before its own action.
async function given(
  path: "receipts" | "write-offs",
  body: object,
): Promise<{ id: number }> {
  const res = await post(`/products/${productId}/${path}`, body);
  expect(res.status).toBe(201);
  return res.body as { id: number };
}

async function givenArchived(): Promise<void> {
  const res = await archive();
  expect(res.status).toBe(200);
}

// One Session serves the whole file: no test here changes Workers or Sessions.
beforeAll(async () => {
  await cleanDatabase();
  await createWorker({ username: "anna", password });
  const res = await request(app)
    .post("/auth/login")
    .send({ username: "anna", password });
  expect(res.status).toBe(200);
  token = res.body.token as string;
});

beforeEach(async () => {
  await cleanProducts();
  productId = await createProduct("Цвях", "NAIL");
});

afterAll(async () => {
  await cleanDatabase();
  await prisma.$disconnect();
});

describe("POST /products/:id/archive", () => {
  it("archives a Product with zero Stock and returns it", async () => {
    await given("receipts", { quantity: 1.5 });
    await given("write-offs", { quantity: 1.5 });

    const res = await archive();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: productId,
      name: "Цвях",
      sku: "NAIL",
      unit: "kilogram",
      stock: 0,
      archived: true,
    });
    expect((await get(`/products/${productId}`)).body).toEqual(res.body);
  });

  it("returns 409 for a Product with Stock and changes nothing", async () => {
    await given("receipts", { quantity: 0.001 });

    const res = await archive();

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: "Cannot archive a Product with Stock: 0.001 left",
    });
    expect((await get(`/products/${productId}`)).body.archived).toBe(false);
  });

  it("returns 200 for an Archived Product and changes nothing", async () => {
    const first = await archive();

    const res = await archive();

    expect(res.status).toBe(200);
    expect(res.body).toEqual(first.body);
  });

  it("does not leave an Archived Product with Stock after a parallel Receipt", async () => {
    const [archived, receipt] = await Promise.all([
      archive(),
      post(`/products/${productId}/receipts`, { quantity: 1 }),
    ]);

    expect([
      [200, 409],
      [409, 201],
    ]).toContainEqual([archived.status, receipt.status]);
    expect((await get(`/products/${productId}`)).body).toMatchObject(
      archived.status === 200
        ? { archived: true, stock: 0 }
        : { archived: false, stock: 1 },
    );
  });
});

describe("POST /products/:id/unarchive", () => {
  it("brings the Product back, and it works as before", async () => {
    await givenArchived();

    const res = await unarchive();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: productId,
      name: "Цвях",
      sku: "NAIL",
      unit: "kilogram",
      stock: 0,
      archived: false,
    });
    const receipt = await given("receipts", { quantity: 5 });
    const corrected = await patch(`/movements/${receipt.id}`, { quantity: 4 });
    expect(corrected.status).toBe(200);
    const renamed = await patch(`/products/${productId}`, { name: "Гвинт" });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ name: "Гвинт", stock: 4 });
  });

  it("returns 200 for a Product that is not archived and changes nothing", async () => {
    await given("receipts", { quantity: 5 });

    const res = await unarchive();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ archived: false, stock: 5 });
  });
});

describe("GET /products", () => {
  it("returns only Products that are not archived, or only Archived Products with archived=true", async () => {
    await createProduct("Гвинт", "SCREW");
    await givenArchived();

    const current = await get("/products");
    const archived = await get("/products?archived=true");

    expect(current.status).toBe(200);
    expect(current.body).toMatchObject([{ sku: "SCREW", archived: false }]);
    expect(current.body).toHaveLength(1);
    expect(archived.status).toBe(200);
    expect(archived.body).toMatchObject([{ sku: "NAIL", archived: true }]);
    expect(archived.body).toHaveLength(1);
  });

  it.each([
    "archived=false",
    "archived=",
    "archived=1",
    "archived=true&archived=true",
  ])("returns 400 for %s", async (query) => {
    const res = await get(`/products?${query}`);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "archived must be true" });
  });
});

describe("an Archived Product", () => {
  let receiptId: number;

  beforeEach(async () => {
    const receipt = await given("receipts", { quantity: 5, comment: "van" });
    receiptId = receipt.id;
    await given("write-offs", { quantity: 5 });
    await givenArchived();
  });

  it("can be opened with its history", async () => {
    const product = await get(`/products/${productId}`);
    const history = await get(`/products/${productId}/movements`);

    expect(product.status).toBe(200);
    expect(product.body).toMatchObject({ archived: true, stock: 0 });
    expect(history.status).toBe(200);
    expect(history.body.movements).toMatchObject([
      { type: "write-off", quantity: 5 },
      { type: "receipt", quantity: 5, comment: "van" },
    ]);
  });

  it.each([
    ["a new name", { name: "Гвинт" }],
    ["a new SKU", { sku: "SCREW" }],
    ["a new Unit", { unit: "litre" }],
    ["its own values", { name: "Цвях", sku: "NAIL" }],
    ["the SKU of another Product", { sku: "OTHER" }],
  ])("rejects %s", async (_case, change) => {
    await createProduct("Болт", "OTHER");
    const before = await get(`/products/${productId}`);

    const res = await patch(`/products/${productId}`, change);

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "The Product is archived" });
    expect((await get(`/products/${productId}`)).body).toEqual(before.body);
  });

  it.each([
    ["a Receipt", "receipts"],
    ["a Write-off", "write-offs"],
  ])("rejects %s", async (_case, path) => {
    const before = await get(`/products/${productId}/movements`);

    const res = await post(`/products/${productId}/${path}`, { quantity: 1 });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "The Product is archived" });
    const after = await get(`/products/${productId}/movements`);
    expect(after.body).toEqual(before.body);
  });

  it.each([
    ["the quantity", { quantity: 6 }],
    ["the comment", { comment: null }],
    ["nothing", { quantity: 5, comment: "van" }],
  ])("rejects a Correction that changes %s", async (_case, change) => {
    const before = await get(`/products/${productId}/movements`);

    const res = await patch(`/movements/${receiptId}`, change);

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "The Product is archived" });
    const after = await get(`/products/${productId}/movements`);
    expect(after.body).toEqual(before.body);
  });

  it("keeps its SKU taken", async () => {
    const otherId = await createProduct("Болт", "OTHER");

    const created = await post("/products", {
      name: "Цвях",
      sku: "nail",
      unit: "piece",
    });
    const changed = await patch(`/products/${otherId}`, { sku: "nail" });

    const error = 'A Product with SKU "NAIL" already exists';
    expect(created.status).toBe(409);
    expect(created.body).toEqual({ error });
    expect(changed.status).toBe(409);
    expect(changed.body).toEqual({ error });
  });
});

describe.each(["archive", "unarchive"])("POST /products/:id/%s", (action) => {
  it.each(["2147483647", "0", "abc"])(
    "returns 404 for the id %s",
    async (id) => {
      const res = await post(`/products/${id}/${action}`);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Product not found" });
    },
  );

  it("returns 401 without a token", async () => {
    const res = await request(app).post(`/products/${productId}/${action}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Unauthorized" });
  });
});
