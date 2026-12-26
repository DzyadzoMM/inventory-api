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

function createProduct(body: unknown) {
  return request(app)
    .post("/products")
    .set("Authorization", `Bearer ${token}`)
    .send(body as object);
}

function getProduct(id: unknown) {
  return request(app)
    .get(`/products/${id}`)
    .set("Authorization", `Bearer ${token}`);
}

function listProducts() {
  return request(app).get("/products").set("Authorization", `Bearer ${token}`);
}

function patchProduct(id: unknown, body: unknown) {
  return request(app)
    .patch(`/products/${id}`)
    .set("Authorization", `Bearer ${token}`)
    .send(body as object);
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
});

afterAll(async () => {
  await cleanProducts();
  await prisma.$disconnect();
});

describe("POST /products", () => {
  it("creates a Product", async () => {
    const res = await createProduct({
      name: "Цвях",
      sku: "NAIL-1",
      unit: "kilogram",
    });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(Number),
      name: "Цвях",
      sku: "NAIL-1",
      unit: "kilogram",
      stock: 0,
      archived: false,
    });
  });

  it("stores the SKU in uppercase", async () => {
    const res = await createProduct({
      name: "Цвях",
      sku: "ab-1ї",
      unit: "piece",
    });

    expect(res.status).toBe(201);
    expect(res.body.sku).toBe("AB-1Ї");
  });

  it("returns 409 for a SKU that another Product has in another letter case", async () => {
    await createProduct({ name: "Цвях", sku: "AB-1", unit: "piece" });

    const res = await createProduct({
      name: "Гвинт",
      sku: "ab-1",
      unit: "piece",
    });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: 'A Product with SKU "AB-1" already exists',
    });
  });

  it("allows two Products with the same name", async () => {
    await createProduct({ name: "Цвях", sku: "A", unit: "piece" });

    const res = await createProduct({ name: "Цвях", sku: "B", unit: "piece" });

    expect(res.status).toBe(201);
  });

  it.each(["piece", "kilogram", "litre", "metre"])(
    "accepts the Unit %s",
    async (unit) => {
      const res = await createProduct({ name: "Цвях", sku: "A", unit });

      expect(res.status).toBe(201);
      expect(res.body.unit).toBe(unit);
    },
  );

  it("removes spaces around the name and SKU before it checks their length", async () => {
    const res = await createProduct({
      name: `  ${"н".repeat(200)}  `,
      sku: `  ${"S".repeat(64)}  `,
      unit: "piece",
    });

    expect(res.status).toBe(201);
    expect(res.body.name).toBe("н".repeat(200));
    expect(res.body.sku).toBe("S".repeat(64));
  });

  it.each([
    ["no body", undefined],
    ["an array", []],
    ["no name", { sku: "A", unit: "piece" }],
    ["no SKU", { name: "Цвях", unit: "piece" }],
    ["no Unit", { name: "Цвях", sku: "A" }],
    ["a name that is not a string", { name: 1, sku: "A", unit: "piece" }],
    ["a SKU that is not a string", { name: "Цвях", sku: 1, unit: "piece" }],
    ["a name of spaces only", { name: "   ", sku: "A", unit: "piece" }],
    ["a SKU of spaces only", { name: "Цвях", sku: "   ", unit: "piece" }],
    [
      "a name of 201 characters",
      { name: "н".repeat(201), sku: "A", unit: "piece" },
    ],
    [
      "a SKU of 65 characters",
      { name: "Цвях", sku: "S".repeat(65), unit: "piece" },
    ],
    // "ß" becomes "SS" in uppercase, so the stored SKU would have 66 characters.
    [
      "a SKU too long in uppercase",
      { name: "Цвях", sku: "ß".repeat(33), unit: "piece" },
    ],
    ["an unknown Unit", { name: "Цвях", sku: "A", unit: "box" }],
    [
      "a Unit in another letter case",
      { name: "Цвях", sku: "A", unit: "Piece" },
    ],
    [
      "a Unit named like an object method",
      { name: "Цвях", sku: "A", unit: "toString" },
    ],
  ])("returns 400 for %s", async (_case, body) => {
    const res = await createProduct(body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: expect.any(String) });
  });
});

const NOT_PRODUCT_IDS = [
  "0",
  "-1",
  "1.5",
  "1e3",
  "abc",
  "%20",
  "%ZZ",
  // Larger than any id the database can hold.
  "2147483648",
  "99999999999999999999",
];

describe("GET /products/:id", () => {
  it("returns the Product", async () => {
    const created = await createProduct({
      name: "Фарба",
      sku: "PAINT",
      unit: "litre",
    });

    const res = await getProduct(created.body.id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: created.body.id,
      name: "Фарба",
      sku: "PAINT",
      unit: "litre",
      stock: 0,
      archived: false,
    });
  });

  it("returns 404 for an unknown id", async () => {
    const res = await getProduct(2147483647);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Product not found" });
  });

  it.each(NOT_PRODUCT_IDS)("returns 404 for the id %s", async (id) => {
    const res = await getProduct(id);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: expect.any(String) });
  });
});

describe("GET /products", () => {
  it("returns an empty list when there are no Products", async () => {
    const res = await listProducts();

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("returns every field of each Product", async () => {
    const created = await createProduct({
      name: "Кабель",
      sku: "CABLE",
      unit: "metre",
    });

    const res = await listProducts();

    expect(res.body).toEqual([
      {
        id: created.body.id,
        name: "Кабель",
        sku: "CABLE",
        unit: "metre",
        stock: 0,
        archived: false,
      },
    ]);
  });

  it("sorts by name in Ukrainian alphabetical order, in any letter case", async () => {
    const names = [
      "Яма",
      "йод",
      "Їжа",
      "ґніт",
      "Ива",
      "єнот",
      "Дріт",
      "Іній",
      "гак",
      "Ель",
    ];
    for (const [index, name] of names.entries()) {
      await createProduct({ name, sku: `S${index}`, unit: "piece" });
    }

    const res = await listProducts();

    // Alphabet: г ґ д е є ж з и і ї й ... я
    expect(res.body.map((product: { name: string }) => product.name)).toEqual([
      "гак",
      "ґніт",
      "Дріт",
      "Ель",
      "єнот",
      "Ива",
      "Іній",
      "Їжа",
      "йод",
      "Яма",
    ]);
  });

  it("sorts names that differ only in letter case by SKU", async () => {
    await createProduct({ name: "цвях", sku: "C", unit: "piece" });
    await createProduct({ name: "Цвях", sku: "B", unit: "piece" });
    await createProduct({ name: "цвях", sku: "A", unit: "piece" });

    const res = await listProducts();

    expect(res.body.map((product: { sku: string }) => product.sku)).toEqual([
      "A",
      "B",
      "C",
    ]);
  });
});

describe("PATCH /products/:id", () => {
  let id: number;

  beforeEach(async () => {
    const res = await createProduct({
      name: "Цвях",
      sku: "NAIL",
      unit: "piece",
    });
    id = res.body.id as number;
  });

  it.each([
    ["the name", { name: " Гвинт " }, { name: "Гвинт" }],
    ["the SKU", { sku: " screw " }, { sku: "SCREW" }],
    ["the Unit", { unit: "litre" }, { unit: "litre" }],
    [
      "the name and the SKU",
      { name: "Гвинт", sku: "screw" },
      { name: "Гвинт", sku: "SCREW" },
    ],
    [
      "all of them",
      { name: "Гвинт", sku: "screw", unit: "metre" },
      { name: "Гвинт", sku: "SCREW", unit: "metre" },
    ],
  ])("changes %s", async (_case, change, expected) => {
    const res = await patchProduct(id, change);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id,
      name: "Цвях",
      sku: "NAIL",
      unit: "piece",
      stock: 0,
      archived: false,
      ...expected,
    });
    expect((await getProduct(id)).body).toEqual(res.body);
  });

  it("accepts the Product's own SKU in another letter case", async () => {
    const res = await patchProduct(id, { sku: "nail" });

    expect(res.status).toBe(200);
    expect(res.body.sku).toBe("NAIL");
  });

  it("returns 409 for the SKU of another Product and changes nothing", async () => {
    await createProduct({ name: "Гвинт", sku: "SCREW", unit: "piece" });

    const res = await patchProduct(id, {
      name: "Болт",
      sku: "screw",
      unit: "litre",
    });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: 'A Product with SKU "SCREW" already exists',
    });
    expect((await getProduct(id)).body).toEqual({
      id,
      name: "Цвях",
      sku: "NAIL",
      unit: "piece",
      stock: 0,
      archived: false,
    });
  });

  it.each([
    ["no body", undefined],
    ["an array", []],
    ["no field to change", {}],
    ["only an unknown field", { colour: "red" }],
    ["an unknown Unit", { unit: "box" }],
    ["a null Unit", { unit: null }],
    ["an unknown Unit next to a valid name", { name: "Гвинт", unit: "box" }],
    ["an empty name", { name: " " }],
    ["a null name", { name: null }],
    ["a name of 201 characters", { name: "н".repeat(201) }],
    ["an empty SKU", { sku: " " }],
    ["a SKU of 65 characters", { sku: "S".repeat(65) }],
    ["a SKU too long in uppercase", { sku: "ß".repeat(33) }],
    ["an invalid SKU next to a valid name", { name: "Гвинт", sku: 1 }],
  ])("returns 400 for %s and changes nothing", async (_case, body) => {
    const res = await patchProduct(id, body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: expect.any(String) });
    expect((await getProduct(id)).body.name).toBe("Цвях");
  });

  it("returns 404 for an unknown id", async () => {
    const res = await patchProduct(2147483647, { name: "Гвинт" });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Product not found" });
  });

  it.each(NOT_PRODUCT_IDS)("returns 404 for the id %s", async (badId) => {
    const res = await patchProduct(badId, { name: "Гвинт" });

    expect(res.status).toBe(404);
  });
});

describe("a Product route without a token", () => {
  it.each([
    ["post", "/products"],
    ["get", "/products"],
    ["get", "/products/1"],
    ["patch", "/products/1"],
  ] as const)("returns 401 for %s %s", async (method, path) => {
    const res = await request(app)[method](path);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Unauthorized" });
  });
});
