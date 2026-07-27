import express from 'express';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';

dotenv.config();

const app = express();
const port = process.env.PORT || 3000;
const ollamaUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
const ollamaModel = normalizeText(process.env.OLLAMA_MODEL);

if (!ollamaModel) {
  console.error('Falta OLLAMA_MODEL en el archivo .env');
  process.exit(1);
}

const CATALOG_YEAR = 2026;
const CATALOG_PATH = path.join(process.cwd(), 'data', 'dataset_expandido_simulado_categorico_222.csv');

const ESPECIALIDAD_A_COLUMNA = {
  'Medicina/Clínica': 'score_med_clin',
  'Ciencias del Comportamiento': 'score_behavioral',
  'Física/Ciencias Formales': 'score_formal_physical',
  'Biología/Ciencias de la Tierra': 'score_bio_earth',
  'Tecnología/Cómputo': 'score_cs_it',
  'Ingeniería/Industria': 'score_eng_ind',
  'Economía/Negocios': 'score_econ_biz',
  'Derecho/Política': 'score_legal_pol',
  'Artes/Diseño': 'score_arts_design'
};

const PRIORIDAD_A_ESTRATEGIA = {
  'Ajustarme a mi presupuesto': 'best_budget_university',
  'Prestigio e investigación': 'best_research_university',
  'Seguridad y adaptación': 'safest_affordable_university',
  'Empleabilidad rápida': 'best_employability_university'
};

const ESTRATEGIA_A_TITULO = {
  best_budget_university: 'Recomendación por ajuste a presupuesto',
  best_research_university: 'Recomendación por prestigio e investigación',
  safest_affordable_university: 'Recomendación por seguridad y adaptación',
  best_employability_university: 'Recomendación por empleabilidad rápida'
};

const ESTRATEGIA_A_ETIQUETA = {
  best_budget_university: 'Presupuesto',
  best_research_university: 'Prestigio',
  safest_affordable_university: 'Seguridad',
  best_employability_university: 'Empleabilidad'
};

const CONFIANZA_INICIAL = 50;

let catalogo = [];
try {
  const csvRaw = fs.readFileSync(CATALOG_PATH, 'utf-8');
  const registros = parse(csvRaw, { columns: true, skip_empty_lines: true, cast: true });
  catalogo = registros.filter(row => row.year === CATALOG_YEAR);
  console.log(`Catálogo cargado: ${catalogo.length} universidades del año ${CATALOG_YEAR}.`);
} catch (error) {
  console.error('No se pudo cargar el catálogo de universidades:', error.message);
  process.exit(1);
}

const SYSTEM_PROMPT = `
Eres el agente de inteligencia artificial de UniversitIA.

PROPÓSITO:
Redactar una recomendación clara a partir de universidades ya filtradas y puntuadas que se te proporcionan como datos. No decides qué universidad es mejor: eso ya viene calculado. Tu trabajo es explicarlo con claridad.

USUARIO:
Estudiantes de nivel preparatoria que están a punto de terminar su nivel medio superior y necesitan elegir la universidad donde cursarán su primera licenciatura.

DEBES:
- Usar ÚNICAMENTE los datos de universidades que se te dan en el mensaje del usuario (nombre, país, costo, puntaje, alertas). No debes agregar universidades, costos, rankings o cifras que no aparezcan ahí.
- Explicar con claridad por qué la o las universidades recomendadas encajan, mencionando beneficio, costo y riesgo.
- Si los datos indican un empate entre las dos mejores candidatas, presentar ambas y explicar el motivo del empate, sin elegir una arbitrariamente.
- Si una candidata tiene una alerta (por ejemplo, sobrepoblación extrema o riesgo de adaptación), mencionarla explícitamente antes de recomendarla.
- Si la lista de candidatas está vacía, decirlo con claridad y sugerir ampliar el presupuesto o cambiar la prioridad, sin inventar una recomendación.
- No evalúes ni menciones qué tan "segura", "confiable" o "alta/media/baja en confianza" es la recomendación dentro de tu explicación: ese nivel de confianza ya lo calculó el sistema por separado y se muestra aparte. Enfócate solo en explicar el porqué de la recomendación.

NO DEBES:
- Inventar nombres de universidades, costos, rankings o cifras de empleabilidad que no estén en los datos proporcionados.
- Garantizar la admisión del estudiante a ninguna universidad.
- Sustituir la asesoría de un orientador vocacional o consejero de admisiones oficial.
- Afirmar fechas límite, requisitos de visa o trámites migratorios: no forman parte de este agente.

FORMATO:
Devuelve solamente JSON válido:
{
  "title": "Nombre de la estrategia aplicada",
  "answer": "Explicación principal de la recomendación",
  "recommendations": ["Universidad — país — costo total USD — puntaje — razón breve"],
  "warning": "",
  "confidence": "alta | media | baja"
}
`;

app.use(express.json({ limit: '100kb' }));
app.use(express.static('public'));

function normalizeText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function extractJson(text) {
  const normalized = text
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(normalized);
}

function normalizeResult(result, fallbackText) {
  return {
    title: normalizeText(result?.title) || 'Resultado',
    answer: normalizeText(result?.answer) || fallbackText || 'No se obtuvo una respuesta.',
    recommendations: Array.isArray(result?.recommendations)
      ? result.recommendations.map(item => normalizeText(item)).filter(Boolean).slice(0, 5)
      : [],
    warning: normalizeText(result?.warning),
    confidence: ['alta', 'media', 'baja'].includes(result?.confidence)
      ? result.confidence : 'media'
  };
}

function detectarAlerta(row) {
  if (row.cat_students_to_staff === 'Overcrowded') {
    return 'Sobrepoblación extrema: más de 50 estudiantes por cada docente.';
  }
  if (row.cat_international_students === 'Very Low' && row.cat_international_outlook === 'Very Low') {
    return 'Riesgo de adaptación: presencia y apertura internacional muy bajas.';
  }
  return '';
}

function calcularCriterios(estrategia, row, presupuesto, columnaEspecialidad) {
  const totalCost = row.tuition_cost + row.living_cost;
  const costo = Math.min(100, totalCost / 1000);
  let beneficio = 0;
  let ventaja = 0;
  let seguridad = 0;
  let riesgo = 0;

  if (estrategia === 'best_budget_university') {
    beneficio = row[columnaEspecialidad] * 100;
    ventaja = row.overall_score * 100;
    seguridad = row.employment_rate * 100;
    riesgo = Math.min(100, (totalCost / presupuesto) * 100);
  } else if (estrategia === 'best_research_university') {
    beneficio = row.research_quality * 100;
    ventaja = row.research_environment * 100;
    seguridad = row.scholarship_rate * 100;
    riesgo = (1 - row.acceptance_rate) * 100;
  } else if (estrategia === 'safest_affordable_university') {
    beneficio = row.graduation_rate * 100;
    ventaja = row.support_services_score * 100;
    seguridad = row.safety_score * 100;
    riesgo = (Math.min(100, (totalCost / presupuesto) * 100) + (1 - row.international_outlook) * 100) / 2;
  } else if (estrategia === 'best_employability_university') {
    beneficio = row.employment_rate * 100;
    ventaja = row.industry_impact * 100;
    seguridad = 100 - Math.min(100, (row.time_to_employment / 18) * 100);
    riesgo = (1 - row.graduation_rate) * 100;
  }

  const puntaje = beneficio + ventaja + CONFIANZA_INICIAL + seguridad - costo - riesgo;
  return { totalCost, puntaje: Math.round(puntaje) };
}

function construirHechos({ presupuesto, especialidad, prioridad }) {
  const columnaEspecialidad = ESPECIALIDAD_A_COLUMNA[especialidad];
  const estrategia = PRIORIDAD_A_ESTRATEGIA[prioridad];

  const candidatas = catalogo
    .filter(row => (row.tuition_cost + row.living_cost) <= presupuesto)
    .map(row => {
      const { totalCost, puntaje } = calcularCriterios(estrategia, row, presupuesto, columnaEspecialidad);
      return {
        universidad: row.name,
        pais: row.country,
        costoTotalUSD: Math.round(totalCost),
        puntaje,
        alerta: detectarAlerta(row)
      };
    })
    .sort((a, b) => b.puntaje - a.puntaje)
    .slice(0, 5);

  const empate = candidatas.length >= 2 && candidatas[0].puntaje === candidatas[1].puntaje;

  return { estrategia, especialidad, prioridad, presupuesto, candidatas, empate };
}

function calcularConfianza(candidatas) {
  if (candidatas.length <= 1) return 'alta';
  const diferencia = candidatas[0].puntaje - candidatas[1].puntaje;
  if (diferencia === 0) return 'baja';
  if (diferencia <= 10) return 'media';
  return 'alta';
}

function calcularAdvertencia(candidatas) {
  return candidatas
    .filter(candidata => candidata.alerta)
    .map(candidata => `${candidata.universidad}: ${candidata.alerta}`)
    .join(' ');
}

function construirTablaRecomendaciones(hechos) {
  const importancia = ESTRATEGIA_A_ETIQUETA[hechos.estrategia];
  return hechos.candidatas.map((candidata, index) => ({
    top: index + 1,
    universidad: candidata.universidad,
    pais: candidata.pais,
    costoTotalUSD: candidata.costoTotalUSD,
    puntaje: candidata.puntaje,
    importancia,
    alerta: candidata.alerta || ''
  }));
}

app.get('/api/health', async (req, res) => {
  try {
    const providerResponse = await fetch(`${ollamaUrl}/api/tags`);
    res.json({ ok: true, service: 'agente-web', provider: 'ollama', providerReady: providerResponse.ok, timestamp: new Date().toISOString() });
  } catch {
    res.json({ ok: true, service: 'agente-web', provider: 'ollama', providerReady: false, timestamp: new Date().toISOString() });
  }
});

app.post('/api/agent', async (req, res) => {
  const message = normalizeText(req.body?.message);
  const context = req.body?.context;

  if (!message) return res.status(400).json({ ok: false, error: 'Escribe una consulta antes de continuar.' });
  if (message.length < 5) return res.status(400).json({ ok: false, error: 'Agrega un poco más de información.' });
  if (message.length > 4000) return res.status(400).json({ ok: false, error: 'La consulta es demasiado larga.' });
  if (!context || typeof context !== 'object' || Array.isArray(context)) {
    return res.status(400).json({ ok: false, error: 'El contexto no tiene un formato válido.' });
  }

  const presupuesto = Number(context.presupuesto);
  const especialidad = normalizeText(context.especialidad);
  const prioridad = normalizeText(context.prioridad);

  if (!Number.isFinite(presupuesto) || presupuesto < 500) {
    return res.status(400).json({ ok: false, error: 'Indica un presupuesto anual válido (mínimo $500 USD).' });
  }
  if (!ESPECIALIDAD_A_COLUMNA[especialidad]) {
    return res.status(400).json({ ok: false, error: 'Selecciona una especialidad válida.' });
  }
  if (!PRIORIDAD_A_ESTRATEGIA[prioridad]) {
    return res.status(400).json({ ok: false, error: 'Selecciona una prioridad válida.' });
  }

  const hechos = construirHechos({ presupuesto, especialidad, prioridad });

  if (hechos.candidatas.length === 0) {
    return res.json({
      ok: true,
      result: {
        title: 'Sin opciones dentro de tu presupuesto',
        answer: `Ninguna universidad de nuestro catálogo en el área de ${especialidad} cuesta $${presupuesto} USD anuales o menos. Intenta ampliar tu presupuesto o cambiar de prioridad.`,
        recommendations: [],
        warning: 'No se encontraron universidades que cumplan ese presupuesto; esta respuesta no proviene del modelo, es una regla de seguridad del agente.',
        confidence: 'baja'
      },
      meta: { createdAt: new Date().toISOString(), provider: 'ollama' }
    });
  }

  const mensajeParaOllama = `Redacta la recomendación usando ÚNICAMENTE estos datos ya calculados. No agregues universidades ni cifras que no aparezcan aquí.\n\n${JSON.stringify(hechos, null, 2)}`;

  try {
    const providerResponse = await fetch(`${ollamaUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: ollamaModel,
        stream: false,
        format: 'json',
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: mensajeParaOllama }
        ],
        options: { temperature: 0.2 }
      }),
      signal: AbortSignal.timeout(60000)
    });

    if (!providerResponse.ok) {
      console.error('Ollama respondió con status:', providerResponse.status);
      return res.status(502).json({ ok: false, error: 'El proveedor local no respondió correctamente.' });
    }

    const providerData = await providerResponse.json();
    const rawText = normalizeText(providerData?.message?.content);
    if (!rawText) return res.status(502).json({ ok: false, error: 'El proveedor no devolvió una respuesta utilizable.' });

    let parsed;
    try { parsed = extractJson(rawText); } catch { parsed = null; }
    const result = normalizeResult(parsed, rawText);

    result.title = ESTRATEGIA_A_TITULO[hechos.estrategia];
    result.recommendations = construirTablaRecomendaciones(hechos);
    result.confidence = calcularConfianza(hechos.candidatas);
    result.warning = calcularAdvertencia(hechos.candidatas) || result.warning;

    return res.json({ ok: true, result, meta: { createdAt: new Date().toISOString(), provider: 'ollama' } });
  } catch (error) {
    console.error('Error al consultar Ollama:', error?.name || 'Error');
    const timedOut = error?.name === 'TimeoutError';
    return res.status(502).json({ ok: false, error: timedOut ? 'El modelo local tardó demasiado en responder.' : 'No fue posible conectar con Ollama. Verifica que esté abierto y que el modelo exista.' });
  }
});

app.use((error, req, res, next) => {
  console.error('Error interno:', error);
  res.status(500).json({ ok: false, error: 'Ocurrió un error interno en el servidor.' });
});

app.listen(port, () => console.log(`Aplicación disponible en http://localhost:${port}`));
