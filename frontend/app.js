const moneyFormatter = new Intl.NumberFormat('zh-CN', {
  style: 'currency',
  currency: 'CNY',
  maximumFractionDigits: 0
});

const state = {
  props: [],
  rentals: [],
  summary: {},
  scrapRequests: [],
  showScrapped: false
};

const damageLabels = {
  none: '无损',
  minor: '轻微磨损',
  moderate: '中度损坏',
  severe: '严重损坏',
  lost: '丢失'
};

const propStatusLabels = {
  available: '可租借',
  rented_out: '已租完',
  scrapping: '报废审核中',
  scrapped: '已报废'
};

const scrapStatusLabels = {
  pending: '待审核',
  approved: '已通过',
  rejected: '已驳回'
};

const api = {
  async get(path) {
    const response = await fetch(path);
    return parseResponse(response);
  },
  async post(path, payload) {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return parseResponse(response);
  },
  async submitScrapRequest(propId, data) {
    return this.post(`/api/props/${propId}/scrap-request`, data);
  },
  async approveScrapRequest(requestId, data) {
    return this.post(`/api/scrap-requests/${requestId}/approve`, data);
  },
  async rejectScrapRequest(requestId, data) {
    return this.post(`/api/scrap-requests/${requestId}/reject`, data);
  },
  async getScrapRequests() {
    return this.get('/api/scrap-requests');
  }
};

async function parseResponse(response) {
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || '请求失败');
  }
  return data;
}

function money(value) {
  return moneyFormatter.format(Number(value || 0));
}

function toast(message) {
  const target = document.querySelector('#toast');
  target.textContent = message;
  target.classList.add('show');
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => target.classList.remove('show'), 2400);
}

async function loadData() {
  const [summary, props, rentals, scrapRequests] = await Promise.all([
    api.get('/api/summary'),
    api.get('/api/props'),
    api.get('/api/rentals'),
    api.getScrapRequests()
  ]);
  state.summary = summary;
  state.props = props;
  state.rentals = rentals;
  state.scrapRequests = scrapRequests;
  renderAll();
}

function renderAll() {
  renderSummary();
  renderActiveRentals();
  renderStockAlerts();
  renderProps();
  renderRentalPicker();
  renderRentals();
  renderReturns();
  renderScrapRequests();
}

function renderSummary() {
  const cards = [
    ['道具种类', state.summary.propCount],
    ['可租库存', state.summary.availableUnits],
    ['租借中订单', state.summary.activeRentalCount],
    ['待收赔付', money(state.summary.compensationReceivable)]
  ];
  document.querySelector('#summaryCards').innerHTML = cards
    .map(([label, value]) => `<article class="metric"><span>${label}</span><strong>${value}</strong></article>`)
    .join('');
}

function renderActiveRentals() {
  const active = state.rentals.filter((rental) => rental.status === 'rented');
  document.querySelector('#activeRentalRows').innerHTML = active.length
    ? active
        .map(
          (rental) => `
          <tr>
            <td>${rental.orderNo}</td>
            <td>${rental.crewName}</td>
            <td>${rental.sceneName}</td>
            <td>${money(rental.rentTotal)}</td>
            <td>${money(rental.depositTotal)}</td>
          </tr>`
        )
        .join('')
    : '<tr><td colspan="5" class="empty">暂无待归还订单</td></tr>';
}

function renderStockAlerts() {
  const alerts = state.props.filter(
    (prop) =>
      prop.status !== 'scrapped' &&
      prop.status !== 'scrapping' &&
      prop.stockAvailable <= Math.max(1, Math.floor(prop.stockTotal * 0.25))
  );
  document.querySelector('#stockAlerts').innerHTML = alerts.length
    ? alerts
        .map(
          (prop) => `
          <article class="alert-item">
            <strong>${prop.name}</strong>
            <div class="meta">可租 ${prop.stockAvailable} / 总库存 ${prop.stockTotal}，编号 ${prop.code}</div>
          </article>`
        )
        .join('')
    : '<div class="empty">库存状态正常</div>';
}

function getStatusTag(prop) {
  if (prop.status === 'scrapped') {
    return '<span class="tag danger">已报废</span>';
  }
  if (prop.status === 'scrapping') {
    return '<span class="tag warn">报废审核中</span>';
  }
  return `<span class="tag ${prop.stockAvailable === 0 ? 'danger' : ''}">可租 ${prop.stockAvailable}/${prop.stockTotal}</span>`;
}

function getStatusBanner(prop) {
  if (prop.status === 'scrapped') {
    return '<div class="status-banner danger">该道具已报废，仅保留历史记录</div>';
  }
  if (prop.status === 'scrapping') {
    return '<div class="status-banner warn">该道具正在报废审核中，暂不可租借</div>';
  }
  return '';
}

function renderProps() {
  const filteredProps = state.showScrapped
    ? state.props
    : state.props.filter((prop) => prop.status !== 'scrapped');

  const toggleLabel = state.showScrapped ? '隐藏已报废' : '显示已报废';

  const panelHead = document.querySelector('#props .list-panel .panel-head');
  if (panelHead && !panelHead.querySelector('.scrap-toggle')) {
    panelHead.insertAdjacentHTML(
      'beforeend',
      `<button class="secondary-action scrap-toggle" id="toggleScrapped">${toggleLabel}</button>`
    );
    document.querySelector('#toggleScrapped').addEventListener('click', () => {
      state.showScrapped = !state.showScrapped;
      renderProps();
    });
  } else if (panelHead) {
    const btn = panelHead.querySelector('.scrap-toggle');
    if (btn) btn.textContent = toggleLabel;
  }

  document.querySelector('#propCards').innerHTML = filteredProps.length
    ? filteredProps
        .map(
          (prop) => `
      <article class="prop-card ${prop.status === 'scrapped' ? 'scrapped' : ''} ${prop.status === 'scrapping' ? 'scrapping' : ''}">
        ${getStatusBanner(prop)}
        <header>
          <div>
            <strong>${prop.name}</strong>
            <div class="meta">${prop.code} · ${prop.category}</div>
          </div>
          ${getStatusTag(prop)}
        </header>
        <div class="line-list">
          <span>日租金 <span class="money">${money(prop.dailyRate)}</span>，押金 <span class="money">${money(prop.deposit)}</span></span>
          <span>替换价 ${money(prop.replacementValue)}</span>
          <span>${prop.conditionNote || '暂无成色备注'}</span>
        </div>
        <div class="card-actions">
          ${prop.stockAvailable > 0 && (prop.status === 'available' || prop.status === 'rented_out') ? `
            <button class="secondary-action" data-action="scrap-request" data-prop-id="${prop.id}">申请报废</button>
          ` : ''}
          ${prop.status === 'scrapping' ? `
            <span class="meta">等待管理员审核</span>
          ` : ''}
          ${prop.status === 'available' && prop.stockAvailable === 0 ? `
            <span class="meta">全部租出中，归还后可申请报废</span>
          ` : ''}
        </div>
      </article>`
        )
        .join('')
    : '<div class="empty">暂无道具</div>';

  document.querySelectorAll('[data-action="scrap-request"]').forEach((btn) => {
    btn.addEventListener('click', () => openScrapRequestModal(btn.dataset.propId));
  });
}

function renderRentalPicker() {
  const availableProps = state.props.filter(
    (prop) => prop.stockAvailable > 0 && prop.status !== 'scrapping' && prop.status !== 'scrapped'
  );
  document.querySelector('#rentalPropPicker').innerHTML = availableProps.length
    ? availableProps
        .map(
          (prop) => `
        <label class="picker-item">
          <span>
            <strong>${prop.name}</strong>
            <span class="meta">${prop.code} · ${money(prop.dailyRate)}/天 · 可租 ${prop.stockAvailable}</span>
          </span>
          <input type="number" min="0" max="${prop.stockAvailable}" value="0" data-prop-id="${prop.id}" />
        </label>`
        )
        .join('')
    : '<div class="empty">暂无可租道具</div>';
}

function renderRentals() {
  document.querySelector('#rentalCards').innerHTML = state.rentals.length
    ? state.rentals
        .map(
          (rental) => `
      <article class="rental-card">
        <header>
          <div>
            <strong>${rental.orderNo}</strong>
            <div class="meta">${rental.crewName} · ${rental.sceneName}</div>
          </div>
          <span class="tag ${rental.status === 'returned' ? '' : 'warn'}">${rental.status === 'returned' ? '已归还' : '租借中'}</span>
        </header>
        <div class="line-list">
          <span>${rental.startDate} 至 ${rental.endDate}</span>
          <span>${rental.items.map((item) => `${item.propName} x${item.quantity}`).join('，')}</span>
          <span>租金 <span class="money">${money(rental.rentTotal)}</span>，押金 <span class="money">${money(rental.depositTotal)}</span>，赔付 <span class="money">${money(rental.compensationTotal)}</span></span>
        </div>
      </article>`
        )
        .join('')
    : '<div class="empty">暂无租赁单</div>';
}

function renderReturns() {
  const active = state.rentals.filter((rental) => rental.status === 'rented');
  document.querySelector('#returnCards').innerHTML = active.length
    ? active
        .map(
          (rental) => `
      <form class="return-card" data-rental-id="${rental.id}">
        <header>
          <div>
            <strong>${rental.orderNo}</strong>
            <div class="meta">${rental.crewName} · 押金 ${money(rental.depositTotal)}</div>
          </div>
          <span class="tag warn">待验损</span>
        </header>
        ${rental.items
          .map(
            (item) => `
          <div class="return-item" data-item-id="${item.id}">
            <div>
              <strong>${item.propName} x${item.quantity}</strong>
              <div class="meta">单项押金 ${money(item.depositAmount)}</div>
            </div>
            <label>损耗程度
              <select name="damageLevel">
                ${Object.entries(damageLabels)
                  .map(([value, label]) => `<option value="${value}">${label}</option>`)
                  .join('')}
              </select>
            </label>
            <label>归还备注<input name="returnCondition" placeholder="划痕、缺件或已清点" /></label>
          </div>`
          )
          .join('')}
        <div class="actions">
          <label>已收赔付款<input name="paidTotal" type="number" min="0" value="0" /></label>
          <button type="submit" class="primary-action">确认归还</button>
        </div>
      </form>`
        )
        .join('')
    : '<div class="empty">当前没有待归还订单</div>';

  document.querySelectorAll('.return-card').forEach((form) => {
    form.addEventListener('submit', handleReturnSubmit);
  });
}

function renderScrapRequests() {
  const pendingRequests = state.scrapRequests.filter((req) => req.status === 'pending');
  const historyRequests = state.scrapRequests.filter((req) => req.status !== 'pending');

  const container = document.querySelector('#scrapRequests');
  if (!container) return;

  container.innerHTML = `
    <section class="panel">
      <div class="panel-head">
        <h2>待审核申请</h2>
      </div>
      <div class="scrap-list">
        ${pendingRequests.length
          ? pendingRequests
              .map(
                (req) => `
          <article class="scrap-card pending">
            <header>
              <div>
                <strong>${req.propName}</strong>
                <div class="meta">${req.propCode} · 申请报废 ${req.quantity} 件</div>
              </div>
              <span class="tag warn">待审核</span>
            </header>
            <div class="line-list">
              <span><strong>报废原因：</strong>${req.reason}</span>
              <span class="meta">申请人：${req.operator} · ${new Date(req.createdAt).toLocaleString('zh-CN')}</span>
            </div>
            <div class="actions">
              <label class="wide">审核备注
                <input type="text" placeholder="可选" data-review-note="${req.id}" />
              </label>
              <button class="primary-action" data-action="approve" data-request-id="${req.id}">通过</button>
              <button class="danger-action" data-action="reject" data-request-id="${req.id}">驳回</button>
            </div>
          </article>`
              )
              .join('')
          : '<div class="empty">暂无待审核申请</div>'}
      </div>
    </section>

    <section class="panel" style="margin-top: 18px;">
      <div class="panel-head">
        <h2>历史记录</h2>
      </div>
      <div class="scrap-list">
        ${historyRequests.length
          ? historyRequests
              .map(
                (req) => `
          <article class="scrap-card ${req.status}">
            <header>
              <div>
                <strong>${req.propName}</strong>
                <div class="meta">${req.propCode} · 报废 ${req.quantity} 件</div>
              </div>
              <span class="tag ${req.status === 'approved' ? 'danger' : ''}">${scrapStatusLabels[req.status]}</span>
            </header>
            <div class="line-list">
              <span><strong>报废原因：</strong>${req.reason}</span>
              ${req.reviewNote ? `<span><strong>审核备注：</strong>${req.reviewNote}</span>` : ''}
              <span class="meta">申请人：${req.operator} · 审核人：${req.reviewer} · ${new Date(req.reviewedAt).toLocaleString('zh-CN')}</span>
            </div>
          </article>`
              )
              .join('')
          : '<div class="empty">暂无历史记录</div>'}
      </div>
    </section>
  `;

  container.querySelectorAll('[data-action="approve"]').forEach((btn) => {
    btn.addEventListener('click', () => handleScrapApprove(btn.dataset.requestId));
  });
  container.querySelectorAll('[data-action="reject"]').forEach((btn) => {
    btn.addEventListener('click', () => handleScrapReject(btn.dataset.requestId));
  });
}

let currentScrapPropId = null;

function openScrapRequestModal(propId) {
  const prop = state.props.find((p) => p.id === propId);
  if (!prop) return;

  currentScrapPropId = propId;

  const modal = document.querySelector('#scrapRequestModal');
  modal.querySelector('.modal-prop-name').textContent = prop.name;
  modal.querySelector('.modal-prop-code').textContent = prop.code;
  modal.querySelector('.modal-max-qty').textContent = prop.stockAvailable;
  modal.querySelector('[name="quantity"]').value = prop.stockAvailable;
  modal.querySelector('[name="quantity"]').max = prop.stockAvailable;
  modal.querySelector('[name="reason"]').value = '';
  modal.querySelector('[name="operator"]').value = '';

  modal.classList.add('show');
}

function closeScrapRequestModal() {
  currentScrapPropId = null;
  document.querySelector('#scrapRequestModal').classList.remove('show');
}

async function handleScrapRequestSubmit(event) {
  event.preventDefault();
  if (!currentScrapPropId) return;

  const form = event.currentTarget;
  const formData = new FormData(form);
  const payload = {
    quantity: Number(formData.get('quantity')),
    reason: formData.get('reason'),
    operator: formData.get('operator') || '操作员'
  };

  try {
    await api.submitScrapRequest(currentScrapPropId, payload);
    toast('报废申请已提交，等待管理员审核');
    closeScrapRequestModal();
    await loadData();
  } catch (error) {
    toast(error.message);
  }
}

async function handleScrapApprove(requestId) {
  const noteInput = document.querySelector(`[data-review-note="${requestId}"]`);
  const reviewNote = noteInput?.value || '';

  try {
    await api.approveScrapRequest(requestId, { reviewNote, reviewer: '管理员' });
    toast('报废申请已通过，库存已扣减');
    await loadData();
  } catch (error) {
    toast(error.message);
  }
}

async function handleScrapReject(requestId) {
  const noteInput = document.querySelector(`[data-review-note="${requestId}"]`);
  const reviewNote = noteInput?.value || '';

  try {
    await api.rejectScrapRequest(requestId, { reviewNote, reviewer: '管理员' });
    toast('报废申请已驳回');
    await loadData();
  } catch (error) {
    toast(error.message);
  }
}

function bindNavigation() {
  document.querySelectorAll('.nav-item').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.nav-item').forEach((item) => item.classList.remove('active'));
      document.querySelectorAll('.view').forEach((view) => view.classList.remove('active'));
      button.classList.add('active');
      document.querySelector(`#${button.dataset.view}`).classList.add('active');
    });
  });
}

function formDataToObject(form) {
  return Object.fromEntries(new FormData(form).entries());
}

async function handlePropSubmit(event) {
  event.preventDefault();
  const payload = formDataToObject(event.currentTarget);
  await api.post('/api/props', payload);
  event.currentTarget.reset();
  toast('道具已入库');
  await loadData();
}

async function handleRentalSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = formDataToObject(form);
  payload.items = [...document.querySelectorAll('#rentalPropPicker input')]
    .map((input) => ({ propId: input.dataset.propId, quantity: Number(input.value) }))
    .filter((item) => item.quantity > 0);

  await api.post('/api/rentals', payload);
  form.reset();
  toast('租赁单已生成，库存已占用');
  await loadData();
}

async function handleReturnSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = {
    paidTotal: Number(new FormData(form).get('paidTotal') || 0),
    items: [...form.querySelectorAll('.return-item')].map((row) => ({
      itemId: row.dataset.itemId,
      damageLevel: row.querySelector('[name="damageLevel"]').value,
      returnCondition: row.querySelector('[name="returnCondition"]').value
    }))
  };

  await api.post(`/api/rentals/${form.dataset.rentalId}/return`, payload);
  toast('归还已确认，赔付金额已计算');
  await loadData();
}

function bindForms() {
  document.querySelector('#refreshBtn').addEventListener('click', loadData);
  document.querySelector('#propForm').addEventListener('submit', (event) => {
    handlePropSubmit(event).catch((error) => toast(error.message));
  });
  document.querySelector('#rentalForm').addEventListener('submit', (event) => {
    handleRentalSubmit(event).catch((error) => toast(error.message));
  });

  const scrapModalForm = document.querySelector('#scrapRequestForm');
  if (scrapModalForm) {
    scrapModalForm.addEventListener('submit', (event) => {
      handleScrapRequestSubmit(event).catch((error) => toast(error.message));
    });
  }
  const scrapModalClose = document.querySelector('#scrapRequestModal .modal-close');
  if (scrapModalClose) {
    scrapModalClose.addEventListener('click', closeScrapRequestModal);
  }
  const scrapModalCancel = document.querySelector('#scrapRequestModal .modal-cancel');
  if (scrapModalCancel) {
    scrapModalCancel.addEventListener('click', closeScrapRequestModal);
  }
}

bindNavigation();
bindForms();
loadData().catch((error) => toast(error.message));
