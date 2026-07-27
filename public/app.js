'use strict';
const HISTORY_KEY = 'agentProductHistory';
const MAX_HISTORY = 20;
const form = document.querySelector('#agent-form');
const presupuestoInput = document.querySelector('#presupuesto');
const especialidadInput = document.querySelector('#especialidad');
const prioridadInput = document.querySelector('#prioridad');
const submitButton = document.querySelector('#submit-button');
const clearButton = document.querySelector('#clear-button');
const exampleButton = document.querySelector('#example-button');
const statusMessage = document.querySelector('#status-message');
const loadingPanel = document.querySelector('#loading-panel');
const resultPanel = document.querySelector('#result-panel');
const historyList = document.querySelector('#history-list');

function setStatus(message, type = 'info') { statusMessage.textContent = message; statusMessage.dataset.type = type; }
function setLoading(value) {
  submitButton.disabled = value;
  presupuestoInput.disabled = value;
  especialidadInput.disabled = value;
  prioridadInput.disabled = value;
  loadingPanel.hidden = !value;
  submitButton.textContent = value ? 'Consultando…' : 'Buscar universidades';
}

function buildMessage({ presupuesto, especialidad, prioridad }) {
  return `Estudiante con presupuesto de $${presupuesto} USD anuales, interesado en ${especialidad}, prioridad: ${prioridad}.`;
}

async function requestAgent({ presupuesto, especialidad, prioridad }) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 75000);
  try {
    const response = await fetch('/api/agent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: buildMessage({ presupuesto, especialidad, prioridad }),
        context: {
          projectName: document.title,
          mode: 'recomendacion',
          presupuesto,
          especialidad,
          prioridad
        }
      }),
      signal: controller.signal
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || `La solicitud falló con código ${response.status}.`);
    if (!data?.ok || !data?.result) throw new Error('El servidor devolvió una respuesta incompleta.');
    return data;
  } finally { window.clearTimeout(timeoutId); }
}

function renderRecommendations(items) {
  const tbody = document.querySelector('#result-recommendations');
  tbody.replaceChildren();
  (Array.isArray(items) ? items : []).forEach(item => {
    const tr = document.createElement('tr');
    const costo = Number(item.costoTotalUSD).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
    const valores = [item.top, item.universidad, item.pais, costo, item.puntaje, item.importancia];
    valores.forEach(valor => { const td = document.createElement('td'); td.textContent = valor; tr.append(td); });
    const alertaCell = document.createElement('td');
    alertaCell.textContent = item.alerta || '—';
    if (item.alerta) alertaCell.classList.add('alert-cell');
    tr.append(alertaCell);
    tbody.append(tr);
  });
}
function renderResult(result, meta, technical) {
  document.querySelector('#result-title').textContent = result.title;
  document.querySelector('#result-answer').textContent = result.answer;
  document.querySelector('#result-confidence').textContent = `Confianza ${result.confidence}`;
  const warning = document.querySelector('#result-warning'); warning.textContent = result.warning; warning.hidden = !result.warning;
  document.querySelector('#result-date').textContent = new Date(meta.createdAt).toLocaleString();
  document.querySelector('#technical-response').textContent = JSON.stringify(technical, null, 2);
  renderRecommendations(result.recommendations); resultPanel.hidden = false;
}

function loadHistory() { try { const value = JSON.parse(localStorage.getItem(HISTORY_KEY)); return Array.isArray(value) ? value : []; } catch { return []; } }
function saveHistory(items) { localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, MAX_HISTORY))); }
function addHistoryItem(input, data) { const history = loadHistory(); history.unshift({ id: crypto.randomUUID(), input, result: data.result, createdAt: data.meta.createdAt }); saveHistory(history); renderHistory(); }
function restoreHistoryItem(item) {
  presupuestoInput.value = item.input.presupuesto;
  especialidadInput.value = item.input.especialidad;
  prioridadInput.value = item.input.prioridad;
  renderResult(item.result, { createdAt: item.createdAt }, item);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function renderHistory() {
  historyList.replaceChildren();
  loadHistory().forEach(item => {
    const li = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = item.result.title;
    const actions = document.createElement('div');
    actions.className = 'history-actions';
    const open = document.createElement('button');
    open.type = 'button'; open.textContent = 'Abrir';
    open.addEventListener('click', () => restoreHistoryItem(item));
    const remove = document.createElement('button');
    remove.type = 'button'; remove.textContent = 'Eliminar';
    remove.addEventListener('click', () => { saveHistory(loadHistory().filter(entry => entry.id !== item.id)); renderHistory(); });
    actions.append(open, remove);
    li.append(title, actions);
    historyList.append(li);
  });
}

form.addEventListener('submit', async event => {
  event.preventDefault();

  const presupuesto = Number(presupuestoInput.value);
  const especialidad = especialidadInput.value;
  const prioridad = prioridadInput.value;

  if (!presupuesto || presupuesto < 500) { setStatus('Ingresa un presupuesto anual válido (mínimo $500).', 'error'); presupuestoInput.focus(); return; }
  if (!especialidad) { setStatus('Selecciona un área de interés.', 'error'); especialidadInput.focus(); return; }
  if (!prioridad) { setStatus('Selecciona tu prioridad principal.', 'error'); prioridadInput.focus(); return; }

  const input = { presupuesto, especialidad, prioridad };
  setLoading(true); setStatus('Enviando solicitud…');
  try { const data = await requestAgent(input); renderResult(data.result, data.meta, data); addHistoryItem(input, data); setStatus('Respuesta recibida.', 'success'); }
  catch (error) {
    let mensaje = error.message;
    if (error.name === 'AbortError') mensaje = 'La solicitud tardó demasiado. Verifica Express y Ollama.';
    else if (error instanceof TypeError) mensaje = 'No se pudo conectar con el servidor. Verifica que esté corriendo (npm run dev).';
    setStatus(mensaje, 'error');
  }
  finally { setLoading(false); }
});

clearButton.addEventListener('click', () => { form.reset(); resultPanel.hidden = true; setStatus('Formulario limpio.'); presupuestoInput.focus(); });
exampleButton.addEventListener('click', () => {
  presupuestoInput.value = exampleButton.dataset.presupuesto;
  especialidadInput.value = exampleButton.dataset.especialidad;
  prioridadInput.value = exampleButton.dataset.prioridad;
});
document.querySelector('#clear-history-button').addEventListener('click', () => { if (confirm('¿Borrar todo el historial local?')) { localStorage.removeItem(HISTORY_KEY); renderHistory(); } });
window.addEventListener('offline', () => setStatus('No hay conexión de red.', 'error'));
window.addEventListener('online', () => setStatus('La conexión se restableció.', 'success'));

fetch('/api/health').then(response => response.json()).then(data => { document.querySelector('#connection-status').textContent = data.providerReady ? 'Servidor y Ollama disponibles' : 'Servidor disponible; revise Ollama'; }).catch(() => { document.querySelector('#connection-status').textContent = 'Servidor no disponible'; });
renderHistory();
