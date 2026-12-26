import { Router, type ErrorRequestHandler, type RequestHandler } from "express";
import { Unit, type MovementType } from "../../generated/prisma/client.js";
import type { Clock } from "../auth.js";
import {
  correctMovement,
  FractionalPiecesError,
  getHistory,
  NegativeHistoryError,
  NotEnoughStockError,
  ProductArchivedError,
  recordMovement,
  toThousandths,
  type MovementChange,
} from "../movements.js";
import {
  archiveProduct,
  changeProduct,
  createProduct,
  FractionalHistoryError,
  getProduct,
  listProducts,
  ProductHasStockError,
  SkuTakenError,
  toStoredSku,
  unarchiveProduct,
  type ProductChange,
} from "../products.js";
import { getSession } from "../require-auth.js";

const MAX_NAME_CHARACTERS = 200;
const MAX_SKU_CHARACTERS = 64;

const MAX_QUANTITY = 1_000_000;
const MAX_COMMENT_CHARACTERS = 500;

const BODY_RULE = "Body must be a JSON object";
const NAME_RULE = `name must be a string of 1 to ${MAX_NAME_CHARACTERS} characters`;
const SKU_RULE = `sku must be a string of 1 to ${MAX_SKU_CHARACTERS} characters`;
const UNIT_RULE = `unit must be one of: ${Object.values(Unit).join(", ")}`;
const QUANTITY_RULE = `quantity must be a number greater than 0 and at most ${MAX_QUANTITY}, with at most three decimal places`;
const BEFORE_RULE = "before must be a positive integer";
const ARCHIVED_RULE = "archived must be true";
const COMMENT_RULE = `comment must be a string of at most ${MAX_COMMENT_CHARACTERS} characters`;

// Returns null when the body is not a JSON object.
function readObject(body: unknown): Record<string, unknown> | null {
  return typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

// Returns the text without spaces at both ends, or null when it is not valid.
function readText(value: unknown, maxCharacters: number): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const text = value.trim();
  // Count Unicode code points, not UTF-16 units, so an emoji is one character.
  const length = [...text].length;
  return length >= 1 && length <= maxCharacters ? text : null;
}

// Uppercase can be longer ("ß" becomes "SS"), so the limit applies to the stored form.
function readSku(value: unknown): string | null {
  return typeof value === "string"
    ? readText(toStoredSku(value), MAX_SKU_CHARACTERS)
    : null;
}

function isUnit(value: unknown): value is Unit {
  return Object.values(Unit).some((unit) => unit === value);
}

// Returns the quantity in thousandths, or null when it is not valid.
function readQuantity(value: unknown): number | null {
  return typeof value === "number" && value > 0 && value <= MAX_QUANTITY
    ? toThousandths(value)
    : null;
}

// Returns null for no comment, or undefined when the comment is not valid.
function readComment(value: unknown): string | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === "string" && value.trim() === "") {
    return null;
  }
  return readText(value, MAX_COMMENT_CHARACTERS) ?? undefined;
}

// Prisma throws on an id larger than its 32-bit Int.
const MAX_ID = 2 ** 31 - 1;

// Returns null when the path parameter cannot be the id of a record.
function readId(param: string): number | null {
  const id = /^[1-9]\d*$/.test(param) ? Number(param) : NaN;
  return id <= MAX_ID ? id : null;
}

// Returns null when the query parameter is not a positive integer. A number
// larger than every id is valid and means the same as the largest id.
function readBefore(value: unknown): number | null {
  return typeof value === "string" && /^[1-9]\d*$/.test(value)
    ? Math.min(Number(value), MAX_ID)
    : null;
}

// Mount after requireAuth: every Product and Movement route needs a Session.
export function productsRouter(now: Clock): Router {
  const router = Router();

  router.post("/products", async (req, res) => {
    const body = readObject(req.body);
    if (!body) {
      res.status(400).json({ error: BODY_RULE });
      return;
    }
    const name = readText(body.name, MAX_NAME_CHARACTERS);
    if (name === null) {
      res.status(400).json({ error: NAME_RULE });
      return;
    }
    const sku = readSku(body.sku);
    if (sku === null) {
      res.status(400).json({ error: SKU_RULE });
      return;
    }
    if (!isUnit(body.unit)) {
      res.status(400).json({ error: UNIT_RULE });
      return;
    }

    const product = await createProduct({ name, sku, unit: body.unit }, now());
    res.status(201).json(product);
  });

  router.get("/products", async (req, res) => {
    const { archived } = req.query;
    if (archived !== undefined && archived !== "true") {
      res.status(400).json({ error: ARCHIVED_RULE });
      return;
    }
    res.status(200).json(await listProducts(archived === "true"));
  });

  router.get("/products/:id", async (req, res) => {
    const id = readId(req.params.id);
    const product = id === null ? null : await getProduct(id);
    if (!product) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    res.status(200).json(product);
  });

  router.patch("/products/:id", async (req, res) => {
    const body = readObject(req.body);
    if (!body) {
      res.status(400).json({ error: BODY_RULE });
      return;
    }
    const change: ProductChange = {};
    if ("name" in body) {
      const name = readText(body.name, MAX_NAME_CHARACTERS);
      if (name === null) {
        res.status(400).json({ error: NAME_RULE });
        return;
      }
      change.name = name;
    }
    if ("sku" in body) {
      const sku = readSku(body.sku);
      if (sku === null) {
        res.status(400).json({ error: SKU_RULE });
        return;
      }
      change.sku = sku;
    }
    if ("unit" in body) {
      if (!isUnit(body.unit)) {
        res.status(400).json({ error: UNIT_RULE });
        return;
      }
      change.unit = body.unit;
    }
    if (Object.keys(change).length === 0) {
      res
        .status(400)
        .json({ error: "Body must have name, sku or unit to change" });
      return;
    }

    const id = readId(req.params.id);
    const product = id === null ? null : await changeProduct(id, change);
    if (!product) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    res.status(200).json(product);
  });

  router.post("/products/:id/archive", async (req, res) => {
    const id = readId(req.params.id);
    const product = id === null ? null : await archiveProduct(id, now());
    if (!product) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    res.status(200).json(product);
  });

  router.post("/products/:id/unarchive", async (req, res) => {
    const id = readId(req.params.id);
    const product = id === null ? null : await unarchiveProduct(id);
    if (!product) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    res.status(200).json(product);
  });

  function recordHandler(type: MovementType): RequestHandler<{ id: string }> {
    return async (req, res) => {
      const body = readObject(req.body);
      if (!body) {
        res.status(400).json({ error: BODY_RULE });
        return;
      }
      const thousandths = readQuantity(body.quantity);
      if (thousandths === null) {
        res.status(400).json({ error: QUANTITY_RULE });
        return;
      }
      const comment = readComment(body.comment);
      if (comment === undefined) {
        res.status(400).json({ error: COMMENT_RULE });
        return;
      }

      const productId = readId(req.params.id);
      const workerId = getSession(res).worker.id;
      const movement =
        productId === null
          ? null
          : await recordMovement(
              { productId, type, thousandths, comment, workerId },
              now(),
            );
      if (!movement) {
        res.status(404).json({ error: "Product not found" });
        return;
      }
      res.status(201).json(movement);
    };
  }

  router.post("/products/:id/receipts", recordHandler("receipt"));
  router.post("/products/:id/write-offs", recordHandler("writeOff"));

  router.get("/products/:id/movements", async (req, res) => {
    const before =
      req.query.before === undefined ? undefined : readBefore(req.query.before);
    if (before === null) {
      res.status(400).json({ error: BEFORE_RULE });
      return;
    }

    const productId = readId(req.params.id);
    const page =
      productId === null ? null : await getHistory(productId, before);
    if (!page) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    res.status(200).json(page);
  });

  router.patch("/movements/:id", async (req, res) => {
    const body = readObject(req.body);
    if (!body) {
      res.status(400).json({ error: BODY_RULE });
      return;
    }
    if ("productId" in body || "type" in body) {
      res.status(400).json({ error: "productId and type cannot be changed" });
      return;
    }
    const change: MovementChange = {};
    if ("quantity" in body) {
      const thousandths = readQuantity(body.quantity);
      if (thousandths === null) {
        res.status(400).json({ error: QUANTITY_RULE });
        return;
      }
      change.thousandths = thousandths;
    }
    if ("comment" in body) {
      const comment = readComment(body.comment);
      if (comment === undefined) {
        res.status(400).json({ error: COMMENT_RULE });
        return;
      }
      change.comment = comment;
    }
    if (Object.keys(change).length === 0) {
      res
        .status(400)
        .json({ error: "Body must have quantity or comment to change" });
      return;
    }

    const id = readId(req.params.id);
    const workerId = getSession(res).worker.id;
    const movement =
      id === null ? null : await correctMovement(id, change, workerId, now());
    if (!movement) {
      res.status(404).json({ error: "Movement not found" });
      return;
    }
    res.status(200).json(movement);
  });

  const domainErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
    if (err instanceof FractionalPiecesError) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (
      err instanceof SkuTakenError ||
      err instanceof FractionalHistoryError ||
      err instanceof NotEnoughStockError ||
      err instanceof NegativeHistoryError ||
      err instanceof ProductArchivedError ||
      err instanceof ProductHasStockError
    ) {
      res.status(409).json({ error: err.message });
      return;
    }
    next(err);
  };
  router.use(domainErrorHandler);

  return router;
}
