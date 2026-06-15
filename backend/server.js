import http from 'node:http';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const frontendRoot = path.join(projectRoot, 'frontend');
const dataFile = path.join(__dirname, 'data.json');
const port = Number(process.env.PORT || 4321);

const damageRatios = {
  none: 0,
  minor: 0.1,
  moderate: 0.35,
  severe: 0.7,
  lost: 1
};

const propStatusLabels = {
  available: '可租借',
  rented_out: '已租完',
  scrapping: '报废审核中',
  scrapped: '已报废'
};

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg'
};

async function readStore() {
  const text = await readFile(dataFile, 'utf8');
  return JSON.parse(text);
}

async function writeStore(store) {
  await writeFile(dataFile, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function badRequest(message, details = {}) {
  const error = new Error(message);
  error.statusCode = 400;
  error.details = details;
  return error;
}

function notFound(message) {
  const error = new Error(message);
  error.statusCode = 404;
  return error;
}

function makeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function toNumber(value, fieldName) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue) || numberValue < 0) {
    throw badRequest(`${fieldName} 必须是非负数字`);
  }
  return Math.round(numberValue);
}

function daysBetween(startDate, endDate) {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    throw badRequest('租期日期不正确');
  }
  return Math.max(1, Math.floor((end - start) / 86400000) + 1);
}

function requireText(payload, fieldName) {
  const value = String(payload[fieldName] || '').trim();
  if (!value) {
    throw badRequest(`${fieldName} 不能为空`);
  }
  return value;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString('utf8');
  if (!body) {
    return {};
  }
  try {
    return JSON.parse(body);
  } catch {
    throw badRequest('请求体必须是 JSON');
  }
}

function enrichRental(rental, props) {
  return {
    ...rental,
    items: rental.items.map((item) => ({
      ...item,
      prop: props.find((prop) => prop.id === item.propId) || null
    }))
  };
}

function getSummary(store) {
  const activeRentals = store.rentals.filter((rental) => rental.status === 'rented');
  const returnedRentals = store.rentals.filter((rental) => rental.status === 'returned');
  const pendingCompensations = store.rentals
    .filter((rental) => rental.status === 'returned' && rental.compensationTotal > rental.paidTotal)
    .reduce((sum, rental) => sum + rental.compensationTotal - rental.paidTotal, 0);

  const activeProps = store.props.filter(
    (prop) => prop.status !== 'scrapped' && prop.status !== 'scrapping'
  );

  return {
    propCount: activeProps.length,
    availableUnits: activeProps.reduce((sum, prop) => sum + prop.stockAvailable, 0),
    activeRentalCount: activeRentals.length,
    returnedRentalCount: returnedRentals.length,
    rentReceivable: store.rentals.reduce((sum, rental) => sum + rental.rentTotal, 0),
    depositHeld: activeRentals.reduce((sum, rental) => sum + rental.depositTotal, 0),
    compensationReceivable: pendingCompensations
  };
}

function createProp(store, payload) {
  const prop = {
    id: makeId('prop'),
    code: requireText(payload, 'code'),
    name: requireText(payload, 'name'),
    category: requireText(payload, 'category'),
    replacementValue: toNumber(payload.replacementValue, 'replacementValue'),
    dailyRate: toNumber(payload.dailyRate, 'dailyRate'),
    deposit: toNumber(payload.deposit, 'deposit'),
    stockTotal: toNumber(payload.stockTotal, 'stockTotal'),
    stockAvailable: toNumber(payload.stockTotal, 'stockTotal'),
    conditionNote: String(payload.conditionNote || '').trim(),
    status: 'available',
    createdAt: new Date().toISOString()
  };

  if (store.props.some((item) => item.code === prop.code)) {
    throw badRequest('道具编号已存在');
  }
  if (prop.stockTotal <= 0) {
    throw badRequest('库存数量必须大于 0');
  }

  store.props.unshift(prop);
  return prop;
}

function createRental(store, payload) {
  const days = daysBetween(payload.startDate, payload.endDate);
  const requestItems = Array.isArray(payload.items) ? payload.items : [];
  if (!requestItems.length) {
    throw badRequest('至少选择一个道具');
  }

  const rental = {
    id: makeId('rental'),
    orderNo: `RO${new Date().toISOString().slice(0, 10).replaceAll('-', '')}${String(store.rentals.length + 1).padStart(3, '0')}`,
    crewName: requireText(payload, 'crewName'),
    contactName: requireText(payload, 'contactName'),
    contactPhone: requireText(payload, 'contactPhone'),
    sceneName: requireText(payload, 'sceneName'),
    startDate: requireText(payload, 'startDate'),
    endDate: requireText(payload, 'endDate'),
    status: 'rented',
    rentTotal: 0,
    depositTotal: 0,
    compensationTotal: 0,
    paidTotal: 0,
    note: String(payload.note || '').trim(),
    createdAt: new Date().toISOString(),
    returnedAt: null,
    items: []
  };

  for (const requestItem of requestItems) {
    const prop = store.props.find((item) => item.id === requestItem.propId);
    if (!prop) {
      throw notFound('道具不存在');
    }
    if (prop.status === 'scrapping') {
      throw badRequest(`${prop.name} 正在报废审核中，暂不可租借`, { propId: prop.id });
    }
    if (prop.status === 'scrapped') {
      throw badRequest(`${prop.name} 已报废，不可租借`, { propId: prop.id });
    }
    const quantity = toNumber(requestItem.quantity, 'quantity');
    if (quantity <= 0) {
      throw badRequest('租借数量必须大于 0');
    }
    if (prop.stockAvailable < quantity) {
      throw badRequest(`${prop.name} 可租库存不足`, { propId: prop.id });
    }

    const rentAmount = prop.dailyRate * quantity * days;
    const depositAmount = prop.deposit * quantity;
    prop.stockAvailable -= quantity;
    prop.status = prop.stockAvailable > 0 ? 'available' : 'rented_out';

    rental.rentTotal += rentAmount;
    rental.depositTotal += depositAmount;
    rental.items.push({
      id: makeId('item'),
      propId: prop.id,
      propName: prop.name,
      quantity,
      dailyRate: prop.dailyRate,
      deposit: prop.deposit,
      days,
      rentAmount,
      depositAmount,
      returnCondition: '',
      damageLevel: 'none',
      compensationAmount: 0
    });
  }

  store.rentals.unshift(rental);
  return rental;
}

function returnRental(store, rentalId, payload) {
  const rental = store.rentals.find((item) => item.id === rentalId);
  if (!rental) {
    throw notFound('租赁单不存在');
  }
  if (rental.status !== 'rented') {
    throw badRequest('只有租借中的订单可以归还');
  }

  const returns = Array.isArray(payload.items) ? payload.items : [];
  let compensationTotal = 0;

  rental.items = rental.items.map((item) => {
    const prop = store.props.find((current) => current.id === item.propId);
    const input = returns.find((current) => current.itemId === item.id) || {};
    const damageLevel = damageRatios[input.damageLevel] === undefined ? 'none' : input.damageLevel;
    const baseValue = prop?.replacementValue || item.deposit;
    const compensationAmount = Math.min(
      item.depositAmount,
      Math.round(baseValue * item.quantity * damageRatios[damageLevel])
    );
    compensationTotal += compensationAmount;

    if (prop) {
      if (prop.status !== 'scrapping' && prop.status !== 'scrapped') {
        prop.stockAvailable += item.quantity;
        prop.stockAvailable = Math.min(prop.stockAvailable, prop.stockTotal);
        prop.status = prop.stockAvailable > 0 ? 'available' : 'rented_out';
      }
      if (String(input.returnCondition || '').trim()) {
        prop.conditionNote = String(input.returnCondition).trim();
      }
    }

    return {
      ...item,
      damageLevel,
      compensationAmount,
      returnCondition: String(input.returnCondition || '').trim()
    };
  });

  rental.status = 'returned';
  rental.compensationTotal = compensationTotal;
  rental.paidTotal = toNumber(payload.paidTotal || 0, 'paidTotal');
  rental.returnedAt = new Date().toISOString();
  return rental;
}

function submitScrapRequest(store, propId, payload) {
  const prop = store.props.find((item) => item.id === propId);
  if (!prop) {
    throw notFound('道具不存在');
  }
  if (prop.status === 'scrapping') {
    throw badRequest('该道具已有报废申请待审核');
  }
  if (prop.status === 'scrapped') {
    throw badRequest('该道具已报废');
  }

  const reason = requireText(payload, 'reason');
  const quantity = toNumber(payload.quantity || prop.stockAvailable, 'quantity');

  if (quantity <= 0) {
    throw badRequest('报废数量必须大于 0');
  }
  if (quantity > prop.stockAvailable) {
    throw badRequest('报废数量不能超过可租库存');
  }

  const request = {
    id: makeId('scrap'),
    propId: prop.id,
    propName: prop.name,
    propCode: prop.code,
    quantity,
    reason,
    status: 'pending',
    operator: payload.operator || '操作员',
    reviewer: null,
    reviewNote: '',
    createdAt: new Date().toISOString(),
    reviewedAt: null
  };

  prop.status = 'scrapping';
  prop.scrapRequestId = request.id;

  store.scrapRequests = store.scrapRequests || [];
  store.scrapRequests.unshift(request);

  return request;
}

function approveScrapRequest(store, requestId, payload) {
  const request = (store.scrapRequests || []).find((item) => item.id === requestId);
  if (!request) {
    throw notFound('报废申请不存在');
  }
  if (request.status !== 'pending') {
    throw badRequest('该申请已审核');
  }

  const prop = store.props.find((item) => item.id === request.propId);
  if (!prop) {
    throw notFound('道具不存在');
  }

  const reviewNote = String(payload?.reviewNote || '').trim();

  prop.stockTotal -= request.quantity;
  prop.stockAvailable -= request.quantity;

  if (prop.stockTotal <= 0) {
    prop.stockTotal = 0;
    prop.stockAvailable = 0;
    prop.status = 'scrapped';
  } else {
    prop.stockAvailable = Math.max(0, Math.min(prop.stockAvailable, prop.stockTotal));
    prop.status = prop.stockAvailable > 0 ? 'available' : 'rented_out';
  }

  prop.scrapRequestId = null;

  request.status = 'approved';
  request.reviewer = payload?.reviewer || '管理员';
  request.reviewNote = reviewNote;
  request.reviewedAt = new Date().toISOString();

  return { request, prop };
}

function rejectScrapRequest(store, requestId, payload) {
  const request = (store.scrapRequests || []).find((item) => item.id === requestId);
  if (!request) {
    throw notFound('报废申请不存在');
  }
  if (request.status !== 'pending') {
    throw badRequest('该申请已审核');
  }

  const prop = store.props.find((item) => item.id === request.propId);
  if (!prop) {
    throw notFound('道具不存在');
  }

  const reviewNote = String(payload?.reviewNote || '').trim();

  prop.status = prop.stockAvailable > 0 ? 'available' : 'rented_out';
  prop.scrapRequestId = null;

  request.status = 'rejected';
  request.reviewer = payload?.reviewer || '管理员';
  request.reviewNote = reviewNote;
  request.reviewedAt = new Date().toISOString();

  return { request, prop };
}

async function handleApi(req, res, pathname) {
  const store = await readStore();
  const method = req.method || 'GET';

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, name: 'rw-proprent' });
  }
  if (method === 'GET' && pathname === '/api/summary') {
    return sendJson(res, 200, getSummary(store));
  }
  if (method === 'GET' && pathname === '/api/props') {
    return sendJson(res, 200, store.props);
  }
  if (method === 'POST' && pathname === '/api/props') {
    const prop = createProp(store, await readBody(req));
    await writeStore(store);
    return sendJson(res, 201, prop);
  }
  if (method === 'GET' && pathname === '/api/rentals') {
    return sendJson(res, 200, store.rentals.map((rental) => enrichRental(rental, store.props)));
  }
  if (method === 'POST' && pathname === '/api/rentals') {
    const rental = createRental(store, await readBody(req));
    await writeStore(store);
    return sendJson(res, 201, enrichRental(rental, store.props));
  }

  const returnMatch = pathname.match(/^\/api\/rentals\/([^/]+)\/return$/);
  if (method === 'POST' && returnMatch) {
    const rental = returnRental(store, returnMatch[1], await readBody(req));
    await writeStore(store);
    return sendJson(res, 200, enrichRental(rental, store.props));
  }

  if (method === 'GET' && pathname === '/api/scrap-requests') {
    return sendJson(res, 200, store.scrapRequests || []);
  }

  const scrapRequestMatch = pathname.match(/^\/api\/props\/([^/]+)\/scrap-request$/);
  if (method === 'POST' && scrapRequestMatch) {
    const request = submitScrapRequest(store, scrapRequestMatch[1], await readBody(req));
    await writeStore(store);
    return sendJson(res, 201, request);
  }

  const scrapApproveMatch = pathname.match(/^\/api\/scrap-requests\/([^/]+)\/approve$/);
  if (method === 'POST' && scrapApproveMatch) {
    const result = approveScrapRequest(store, scrapApproveMatch[1], await readBody(req));
    await writeStore(store);
    return sendJson(res, 200, result);
  }

  const scrapRejectMatch = pathname.match(/^\/api\/scrap-requests\/([^/]+)\/reject$/);
  if (method === 'POST' && scrapRejectMatch) {
    const result = rejectScrapRequest(store, scrapRejectMatch[1], await readBody(req));
    await writeStore(store);
    return sendJson(res, 200, result);
  }

  throw notFound('接口不存在');
}

async function serveStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.normalize(path.join(frontendRoot, safePath));
  if (!filePath.startsWith(frontendRoot)) {
    throw notFound('文件不存在');
  }

  const info = await stat(filePath).catch(() => null);
  if (!info || !info.isFile()) {
    throw notFound('文件不存在');
  }

  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
  createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url.pathname);
      return;
    }
    await serveStatic(req, res, decodeURIComponent(url.pathname));
  } catch (error) {
    const statusCode = error.statusCode || 500;
    sendJson(res, statusCode, {
      message: error.message || '服务异常',
      details: error.details || undefined
    });
  }
});

server.listen(port, () => {
  console.log(`rw-proprent is running at http://localhost:${port}`);
});
