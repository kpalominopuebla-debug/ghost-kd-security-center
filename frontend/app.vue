<template>
  <main v-if="!session" class="login">
    <form v-if="sessionReady" class="panel" @submit.prevent="login">
      <select v-model="language" class="language-picker" :aria-label="translate('Idioma')">
        <option value="es" lang="es">Español</option>
        <option value="en" lang="en">English</option>
      </select>
      <h1>{{ translate('Acceso a GHOST KD') }}</h1>
      <label for="email">{{ translate('Correo') }}</label>
      <input id="email" v-model="credentials.email" type="email" autocomplete="username" required />
      <label for="password">{{ translate('Contraseña') }}</label>
      <input id="password" v-model="credentials.password" type="password" autocomplete="current-password" required />
      <button :disabled="signingIn">{{ translate('Iniciar sesión') }}</button>
      <p v-if="error" role="alert">{{ error }}</p>
    </form>
    <p v-else>{{ translate('Cargando sesión…') }}</p>
  </main>
  <div v-else class="app">
    <aside class="sidebar">
      <div class="brand">
        <div class="logo">G</div>
        <div><strong>GHOST KD</strong><span>{{ translate('Centro de seguridad') }}</span></div>
      </div>
      <nav>
        <a v-for="t in tabs" :key="t" :class="{active: tab===t}" @click="tab=t">{{ localizedCode(t) }}</a>
      </nav>
      <div class="sidebar-bottom">
        <select v-model="language" class="language-picker" :aria-label="translate('Idioma')">
        <option value="es" lang="es">Español</option>
        <option value="en" lang="en">English</option>
      </select>
        <small>{{ session.email }}</small>
        <small>{{ session.roles.map(localizedCode).join(' · ') }}</small>
        <button @click="logout">{{ translate('Cerrar sesión') }}</button>
      </div>
    </aside>
    <main>
      <header>
        <div><div class="eyebrow">{{ translate('Centro de seguridad') }} · {{ session.roles.map(localizedCode).join(' · ') }}</div><h1>{{ localizedCode(tab) }}</h1><p>{{ subtitle }}</p></div>
        <button v-if="tab==='Assets'" :disabled="!canWrite" @click="openAssetForm()">{{ translate('+ Nuevo activo') }}</button>
        <button v-if="tab==='Reports'" :disabled="!canWrite || creatingReport" @click="createReport">{{ translate('+ Generar reporte JSON') }}</button>
      </header>

      <div v-if="error" class="alert">{{ error }}</div>

      <section v-if="tab==='Dashboard'" class="cards">
        <div class="card score"><span>{{ translate('Puntuación de seguridad') }}</span><strong>{{ dashboard.score ?? '—' }}</strong><small>{{ translate('Fuente:') }} {{ localizedCode(dashboard.source) }}</small></div>
        <div class="card"><span>{{ translate('Activos') }}</span><strong>{{ dashboard.assets ?? '—' }}</strong><small>{{ translate('Monitorizados') }}</small></div>
        <div class="card"><span>{{ translate('Hallazgos abiertos') }}</span><strong>{{ dashboard.openFindings ?? '—' }}</strong><small>{{ translate('Requieren atención') }}</small></div>
        <div class="card"><span>{{ translate('Críticos / Altos') }}</span><strong class="danger">{{ dashboard.critical ?? 0 }} / {{ dashboard.high ?? 0 }}</strong><small>{{ translate('Medios:') }} {{ dashboard.medium ?? 0 }} · Bajos: {{ dashboard.low ?? 0 }}</small></div>
      </section>

      <section v-if="tab==='Dashboard'" class="grid">
        <div class="panel"><div class="panel-head"><h2>{{ translate('Vulnerabilidades recientes') }}</h2><span>{{ findings.length }} {{ translate('hallazgos') }}</span></div>
          <div v-for="f in findings.slice(0,8)" :key="f.id" class="finding">
            <div><b>{{ f.title }}</b><small>{{ f.id }} · {{ f.asset || f.asset_id }} · {{ translate('Riesgo') }} {{ f.riskScore ?? '—' }}</small></div>
            <div class="finding-right"><span :class="['badge', String(f.severity).toLowerCase()]">{{ localizedCode(f.severity) }}</span><span class="status">{{ localizedCode(f.status) }}</span></div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>{{ translate('Trabajo pendiente') }}</h2></div>
          <dl class="workload">
            <div><dt>{{ translate('Hallazgos vencidos') }}</dt><dd>{{ dashboard.overdueFindings ?? '—' }}</dd></div>
            <div><dt>{{ translate('Correcciones por verificar') }}</dt><dd>{{ dashboard.awaitingVerification ?? '—' }}</dd></div>
            <div><dt>{{ translate('Revisiones por atender') }}</dt><dd>{{ dashboard.queuedReviews ?? '—' }}</dd></div>
          </dl>
        </div>
      </section>

      <section v-if="tab==='Assets'" class="panel">
        <form v-if="showAssetForm && canWrite" class="form inventory-form" @submit.prevent="saveAsset">
          <label v-if="!editAssetId">{{ translate('Nombre') }} <input v-model="assetForm.name" maxlength="200" required /></label>
          <label v-if="!editAssetId"><span id="inventory-type-label">{{ translate('Tipo') }}</span>
            <select v-model="assetForm.type" aria-labelledby="inventory-type-label">
              <option value="WEB">{{ translate('Sitio web') }}</option>
              <option value="APP">{{ translate('Aplicación web') }}</option>
              <option value="STORE">{{ translate('Tienda en línea') }}</option>
              <option value="API">API</option>
              <option value="MOBILE">{{ translate('Aplicación móvil') }}</option>
              <option value="INFRA">{{ translate('Infraestructura') }}</option>
            </select>
          </label>
          <label>{{ translate('Entorno') }} <input v-model="assetForm.environment" maxlength="40" :placeholder="translate('DEV, STAGING o PROD')" /></label>
          <label>URL <input v-model="assetForm.url" type="url" maxlength="2048" placeholder="https://ejemplo.com" /></label>
          <label>{{ translate('Responsable') }} <input v-model="assetForm.owner" maxlength="160" :placeholder="translate('Equipo o persona responsable')" /></label>
          <label class="scope-field">{{ translate('Alcance autorizado') }}
            <textarea v-model="assetForm.authorizedScope" maxlength="2000" rows="3" :placeholder="translate('Dominios, rutas y exclusiones acordadas')"></textarea>
          </label>
          <button :disabled="savingAsset">{{ translate('Guardar activo') }}</button>
          <button type="button" class="secondary" @click="showAssetForm = false">{{ translate('Cancelar') }}</button>
        </form>
        <form v-if="certificateAsset && canWrite" class="form inventory-form" @submit.prevent="saveCertificate">
          <label class="scope-field">{{ translate('Certificado público PEM de') }} {{ certificateAsset.name }}
            <textarea v-model="certificatePem" maxlength="16384" rows="5" required placeholder="-----BEGIN CERTIFICATE-----"></textarea>
          </label>
          <button :disabled="savingCertificate">{{ translate('Guardar evidencia TLS') }}</button>
          <button type="button" class="secondary" @click="closeCertificateForm">{{ translate('Cancelar') }}</button>
        </form>
        <form v-if="findingAsset && canWrite" class="form inventory-form" @submit.prevent="saveFinding">
          <h2 class="scope-field">{{ translate('Nuevo hallazgo en') }} {{ findingAsset.name }}</h2>
          <label>{{ translate('Título') }} <input v-model="findingForm.title" maxlength="300" required /></label>
          <label><span id="finding-severity-label">{{ translate('Severidad') }}</span>
            <select v-model="findingForm.severity" aria-labelledby="finding-severity-label">
              <option v-for="severity in findingSeverities" :key="severity" :value="severity">{{ localizedCode(severity) }}</option>
            </select>
          </label>
          <label class="scope-field">{{ translate('Evidencia') }}
            <textarea v-model="findingForm.evidence" rows="3" maxlength="8000" :placeholder="translate('Observaciones verificadas, sin credenciales')"></textarea>
          </label>
          <label class="scope-field">{{ translate('Impacto') }} <textarea v-model="findingForm.impact" rows="2" maxlength="4000"></textarea></label>
          <label class="scope-field">{{ translate('Recomendación') }} <textarea v-model="findingForm.recommendation" rows="2" maxlength="4000"></textarea></label>
          <button :disabled="savingFinding">{{ translate('Guardar hallazgo') }}</button>
          <button type="button" class="secondary" @click="closeFindingForm">{{ translate('Cancelar') }}</button>
        </form>
        <p v-if="!assets.length">{{ translate('Aún no hay activos registrados.') }}</p>
        <div v-for="a in assets" :key="a.id" class="finding inventory-entry">
          <div>
            <b>{{ a.name }}</b><small>{{ localizedCode(a.type) }} · {{ a.environment || translate('Entorno sin registrar') }}</small>
            <small v-if="a.url">{{ a.url }}</small>
            <small>{{ translate('Responsable:') }} {{ a.owner || translate('Sin asignar') }}</small>
            <small class="inventory-scope">{{ translate('Alcance autorizado:') }} {{ a.authorizedScope || translate('Sin registrar') }}</small>
            <div v-if="certificates[a.id]" class="certificate-evidence">
              <strong>TLS · {{ certificates[a.id].stale ? translate('URL modificada') : localizedCode(certificates[a.id].validity) }}</strong>
              <small v-if="certificates[a.id].stale">{{ translate('Evidencia asociada a') }} {{ certificates[a.id].hostname }}. {{ translate('Actualiza el certificado.') }}</small>
              <small v-else>{{ certificates[a.id].hostnameMatches ? translate('Nombre compatible') : translate('Nombre incompatible') }} · {{ certificates[a.id].hostname }}</small>
              <small>{{ translate('Vence el') }} {{ certificateDate(certificates[a.id].validUntil) }} UTC</small>
            </div>
            <small v-else>{{ translate('Sin evidencia TLS registrada') }}</small>
          </div>
          <div v-if="canWrite" class="inventory-actions">
            <button type="button" class="secondary" @click="openAssetForm(a)">{{ translate('Editar ficha') }}</button>
            <button type="button" class="secondary" @click="openFindingForm(a)">{{ translate('Nuevo hallazgo') }}</button>
            <button v-if="a.url" type="button" class="secondary" @click="openCertificateForm(a)">{{ translate('Registrar TLS') }}</button>
          </div>
        </div>
      </section>

      <section v-if="tab==='Findings'" class="panel">
        <div class="form">
          <label><input v-model="overdueOnly" type="checkbox" /> {{ translate('Solo vencidos') }}</label>
          <select v-model="statusFilter" :aria-label="translate('Filtrar por estado')"><option value="">{{ translate('Todos los estados') }}</option><option v-for="s in statuses" :key="s" :value="s">{{ localizedCode(s) }}</option></select>
        </div>
        <p v-if="!filteredFindings.length">{{ translate('No hay hallazgos para mostrar.') }}</p>
        <div v-for="f in filteredFindings" :key="f.id">
          <div class="finding">
            <div>
              <b>{{ f.title }}</b><small>{{ f.id }} · {{ f.asset || f.asset_id }} · {{ translate('Riesgo') }} {{ f.riskScore }}</small>
              <small>{{ f.owner || translate('Sin responsable') }} · {{ f.dueDate || translate('Sin fecha objetivo') }}</small>
              <small v-if="f.overdue" class="finding-overdue">{{ translate('Vencido') }}</small>
            </div>
            <div class="finding-right">
              <span :class="['badge', String(f.severity).toLowerCase()]">{{ localizedCode(f.severity) }}</span>
              <select v-model="f.status" :aria-label="translate('Estado del hallazgo')" :disabled="!canWrite" @change="changeStatus(f)"><option v-for="s in statuses" :key="s" :value="s">{{ localizedCode(s) }}</option></select>
              <button v-if="canReview" type="button" class="secondary" @click="viewFinding(f.id)">{{ findingDetail?.id === f.id ? translate('Cerrar detalle') : translate('Ver detalle') }}</button>
            </div>
          </div>
          <div v-if="canReview && findingDetail?.id === f.id" class="finding-detail">
            <dl>
            <dt>{{ translate('Evidencia') }}</dt><dd>{{ findingDetail.evidence || translate('Sin registrar') }}</dd>
            <dt>{{ translate('Impacto') }}</dt><dd>{{ findingDetail.impact || translate('Sin registrar') }}</dd>
            <dt>{{ translate('Recomendación') }}</dt><dd>{{ findingDetail.recommendation || translate('Sin registrar') }}</dd>
            </dl>
            <form v-if="canWrite" class="form inventory-form" @submit.prevent="saveFollowUp(f.id)">
              <label>{{ translate('Responsable de la corrección') }} <input v-model="followUpForm.owner" maxlength="160" /></label>
              <label>{{ translate('Fecha objetivo') }} <input v-model="followUpForm.dueDate" type="date" /></label>
              <button :disabled="savingFollowUp">{{ translate('Guardar seguimiento') }}</button>
            </form>
            <section class="finding-verifications">
              <h3>{{ translate('Verificación de la corrección') }}</h3>
              <p v-if="!findingDetail.verifications.length">{{ translate('Aún no hay resultados de verificación.') }}</p>
              <ul v-else>
                <li v-for="verification in findingDetail.verifications" :key="verification.id">
                  <strong>{{ verification.status === 'PASSED' ? translate('Corrección verificada') : translate('Corrección insuficiente') }}</strong>
                  <span v-if="verification.verified_at"> · {{ new Date(verification.verified_at).toLocaleString(language) }}</span>
                  <p>{{ verification.notes }}</p>
                </li>
              </ul>
              <form v-if="canWrite && ['FIXED', 'RETEST'].includes(f.status)"
                class="form inventory-form" @submit.prevent="saveVerification(f.id)">
                <label><span id="verification-result">{{ translate('Resultado') }}</span>
                  <select v-model="verificationForm.result" aria-labelledby="verification-result" required>
                    <option value="" disabled>{{ translate('Selecciona un resultado') }}</option>
                    <option value="PASSED">{{ translate('Corrección verificada') }}</option>
                    <option value="FAILED">{{ translate('Corrección insuficiente') }}</option>
                  </select>
                </label>
                <label class="scope-field">{{ translate('Observaciones') }}
                  <textarea v-model="verificationForm.notes" rows="3" maxlength="4000" required></textarea>
                </label>
                <button :disabled="savingVerification">{{ translate('Guardar verificación') }}</button>
              </form>
            </section>
          </div>
        </div>
      </section>

      <section v-if="tab==='Scans'" class="panel">
        <form v-if="canWrite" class="form" @submit.prevent="runScan">
          <label>{{ translate('Activo') }} <select v-model="scanAsset" :aria-label="translate('Activo de la revisión')"><option v-for="a in assets" :key="a.id" :value="a.id">{{ a.name }}</option></select></label>
          <label>{{ translate('Tipo') }} <select v-model="scanType" :aria-label="translate('Tipo de revisión')"><option>WEB</option><option>API</option><option>SAST</option><option>DAST</option></select></label>
          <button :disabled="!scanAsset || savingReview">{{ translate('Guardar solicitud') }}</button>
        </form>
        <p v-if="!scans.length">{{ translate('Aún no hay solicitudes de revisión.') }}</p>
        <div v-for="s in scans" :key="s.id">
          <div class="finding">
            <div><b>{{ s.asset_name || s.asset_id || s.assetId }}</b>
              <small>{{ s.scan_type || s.type }} · {{ localizedCode(s.status) }}</small>
              <small v-if="s.resolution_notes" class="inventory-scope">{{ s.resolution_notes }}</small>
            </div>
            <button v-if="canWrite && s.status === 'QUEUED'" type="button" class="secondary" @click="openReviewResolution(s.id)">{{ translate('Cerrar solicitud') }}</button>
          </div>
          <form v-if="canWrite && reviewId === s.id && s.status === 'QUEUED'" class="form inventory-form" @submit.prevent="resolveReview">
            <label>{{ translate('Resultado') }} <select v-model="reviewForm.status" :aria-label="translate('Resultado de la revisión')" required>
              <option value="" disabled>{{ translate('Selecciona un resultado') }}</option>
              <option value="COMPLETED">{{ translate('Completada') }}</option><option value="CANCELLED">{{ translate('Cancelada') }}</option>
            </select></label>
            <label class="scope-field">{{ translate('Observaciones de la revisión') }} <textarea v-model="reviewForm.notes" maxlength="4000" rows="3" required></textarea></label>
            <button :disabled="savingReview">{{ translate('Guardar cierre') }}</button>
            <button type="button" class="secondary" @click="reviewId = ''">{{ translate('Cancelar') }}</button>
          </form>
        </div>
      </section>

      <section v-if="tab==='Reports'" class="panel">
        <div v-for="r in reports" :key="r.id" class="finding">
          <div>
            <b>{{ r.name }}</b><small>{{ r.format }} · {{ r.downloadable ? translate('Disponible') : translate('Sin archivo') }}</small>
            <small v-if="r.created_at">{{ new Date(r.created_at).toLocaleString(language) }}</small>
          </div>
          <a v-if="r.downloadable" class="report-download" :href="`/api/v1/reports/${r.id}/download`" download>{{ translate('Descargar JSON') }}</a>
        </div>
        <p v-if="!reports.length">{{ translate('Aún no hay reportes.') }}</p>
      </section>

      <section v-if="tab==='Audit'" class="panel">
        <div v-for="(l,i) in auditLogs" :key="i" class="finding"><div><b>{{ localizedCode(l.action) }}</b><small>{{ l.resource_type ? localizedCode(l.resource_type) : '' }} {{ l.resource_id || l.resource || '' }} · {{ l.created_at || l.at }}</small></div></div>
        <small v-if="!auditLogs.length">{{ translate('Sin actividad registrada.') }}</small>
      </section>

      <section v-if="tab==='Usuarios'" class="panel">
        <div v-for="account in users" :key="account.id" class="finding">
          <div><b>{{ account.email }}</b></div>
          <form class="form" @submit.prevent="saveAccess(account)">
            <label v-for="role in roleOptions" :key="role">
              <input v-model="account.roles" type="checkbox" :value="role" :disabled="account.id === session.id" /> {{ localizedCode(role) }}
            </label>
            <label><input v-model="account.active" type="checkbox" :disabled="account.id === session.id" /> {{ translate('Activa') }}</label>
            <button :disabled="account.id === session.id || !account.roles.length || savingAccess">{{ translate('Guardar acceso') }}</button>
          </form>
        </div>
      </section>

    </main>
  </div>
</template>

<script setup lang="ts">
import { english, codeLabels, type Language } from './translations'

const language = ref<Language>('es')
useHead({ htmlAttrs: { lang: language }, title: 'GHOST KD' })
const translate = (spanish: string) => language.value === 'en' ? english[spanish] ?? spanish : spanish
const localizedCode = (code?: string) => code ? translate(codeLabels[code] ?? code) : '—'
watch(language, (value) => {
  error.value = ''
  if (import.meta.client) localStorage.setItem('ghost-kd-language', value)
})

const api = () => '/api/v1'
type Session = { id: string; email: string; roles: string[] }
type Account = Session & { active: boolean }
const roleOptions = ['ADMIN', 'ANALYST', 'AUDITOR', 'VIEWER']
const users = ref<Account[]>([])
const savingAccess = ref(false)
const session = ref<Session | null>(null)
const sessionReady = ref(false)
const signingIn = ref(false)
const credentials = reactive({ email: '', password: '' })
const canWrite = computed(() => session.value?.roles.includes('ANALYST') ?? false)
const canReview = computed(() => canWrite.value || session.value?.roles.includes('AUDITOR'))
const isAdmin = computed(() => session.value?.roles.includes('ADMIN'))
const canAudit = computed(() => session.value?.roles.some(role => role === 'AUDITOR' || role === 'ADMIN'))
const tabs = computed(() => [
  'Dashboard', 'Assets', 'Findings',
  ...(canReview.value ? ['Scans', 'Reports'] : []),
  ...(canAudit.value ? ['Audit'] : []),
  ...(isAdmin.value ? ['Usuarios'] : []),
])
const tab = ref('Dashboard')
const error = ref('')
const dashboard = ref<any>({})
type Asset = {
  id: string; name: string; type: string; environment: string | null;
  url?: string | null; owner?: string | null; authorizedScope?: string | null;
}
type CertificateEvidence = {
  assetId: string; hostname: string; hostnameMatches: boolean; validUntil: string;
  stale: boolean; validity: 'NOT_YET_VALID' | 'EXPIRED' | 'EXPIRING' | 'VALID';
}
const certificates = ref<Record<string, CertificateEvidence>>({})
const certificateAsset = ref<Asset | null>(null)
const certificatePem = ref('')
const savingCertificate = ref(false)
const assets = ref<Asset[]>([])
const findings = ref<any[]>([])
type Verification = { id: string; status: string; notes?: string; verified_at?: string }
type FindingDetail = {
  id: string; evidence?: string; impact?: string; recommendation?: string; verifications: Verification[];
}
const verificationForm = reactive({ result: '', notes: '' })
const savingVerification = ref(false)
const findingDetail = ref<FindingDetail | null>(null)
let findingDetailRequest = 0
const findingSeverities = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO']
const findingAsset = ref<Asset | null>(null)
const findingForm = reactive({ title: '', severity: 'MEDIUM', evidence: '', impact: '', recommendation: '' })
const savingFinding = ref(false)
const scans = ref<any[]>([])
type Report = { id: string; name: string; format: string; created_at?: string; downloadable: boolean }
const reports = ref<Report[]>([])
const creatingReport = ref(false)
const auditLogs = ref<any[]>([])
const statuses = ['NEW','CONFIRMED','IN_PROGRESS','FIXED','RETEST','RESOLVED','FALSE_POSITIVE','ACCEPTED_RISK']
const statusFilter = ref('')
const overdueOnly = ref(false)
const followUpForm = reactive({ owner: '', dueDate: '' })
const savingFollowUp = ref(false)
const showAssetForm = ref(false)
const editAssetId = ref('')
const savingAsset = ref(false)
const assetForm = reactive({ name: '', type: 'WEB', environment: 'STAGING', url: '', owner: '', authorizedScope: '' })
const scanAsset = ref(''); const scanType = ref('WEB')
const reviewId = ref('')
const reviewForm = reactive({ status: '', notes: '' })
const savingReview = ref(false)

const subtitle = computed(() => translate(({
  Dashboard:'Estado general de seguridad de tus activos.',
  Assets:'Inventario de activos monitorizados.',
  Findings:'Consulta y actualiza el ciclo de vida de los hallazgos.',
  Scans:'Gestiona solicitudes de revisión manual de los activos.',
  Reports:'Consulta y descarga las instantáneas del inventario y los hallazgos.',
  Audit:'Trazabilidad de acciones sensibles.',
  Usuarios:'Gestiona los roles y el acceso de las cuentas del equipo.',
} as Record<string, string>)[tab.value] ?? ''))

const filteredFindings = computed(() => findings.value.filter(f =>
  (!statusFilter.value || f.status === statusFilter.value) && (!overdueOnly.value || f.overdue),
))
async function request<T = any>(path: string, options: { method?: 'POST' | 'PATCH'; body?: object } = {}) {
  const currentSession = session.value
  try {
    return await $fetch<T>(`${api()}/${path}`, { ...options, retry: 0, headers: { 'x-ghost-request': '1' } })
  } catch (e: any) {
    if (e.status === 401 && session.value === currentSession) session.value = null
    throw e
  }
}

async function login() {
  if (signingIn.value) return
  signingIn.value = true
  error.value = ''
  try {
    session.value = await request<Session>('auth/login', { method: 'POST', body: credentials })
    tab.value = 'Dashboard'
    await load()
  } catch (e: any) {
    error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo iniciar sesión.')
  } finally {
    credentials.password = ''
    signingIn.value = false
  }
}

async function logout() {
  try {
    await request('auth/logout', { method: 'POST' })
    session.value = null
    dashboard.value = {}; assets.value = []; findings.value = []
    scans.value = []; reports.value = []; auditLogs.value = []; users.value = []
    certificates.value = {}
    closeCertificateForm()
    closeFindingForm()
    findingDetail.value = null
    findingDetailRequest++
    error.value = ''
  } catch (e: any) {
    error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo cerrar la sesión.')
  }
}

async function load() {
  const currentSession = session.value
  if (!currentSession) return
  error.value = ''
  try {
    if (tab.value === 'Usuarios' && isAdmin.value) {
      const accounts = await request<Account[]>('users')
      if (session.value === currentSession) users.value = accounts
      return
    }
    const [d,a,f,s,r,au,tls] = await Promise.all([
      request('dashboard'), request('assets'), request('findings'),
      canReview.value ? request('scans') : [],
      canReview.value ? request<Report[]>('reports') : [],
      canAudit.value ? request('audit') : [],
      tab.value === 'Assets' ? request<CertificateEvidence[]>('certificates') : null,
    ])
    if (session.value !== currentSession) return
    if (tls) certificates.value = Object.fromEntries(tls.map(item => [item.assetId, item]))
    dashboard.value = d; assets.value = a as Asset[]; findings.value = f as any[]
    scans.value = s as any[]; reports.value = r; auditLogs.value = au as any[]
    if (!assets.value.some(asset => asset.id === scanAsset.value)) {
      scanAsset.value = assets.value[0]?.id ?? ''
    }
  } catch (e:any) { error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo cargar el panel.') }
}
async function saveAccess(account: Account) {
  if (savingAccess.value) return
  savingAccess.value = true
  try {
    await request(`users/${account.id}`, { method: 'PATCH', body: { active: account.active, roles: account.roles } })
    await load()
  } catch (e: any) {
    await load()
    error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo actualizar el acceso.')
  } finally {
    savingAccess.value = false
  }
}
async function runScan() {
  if (!scanAsset.value || savingReview.value) return
  savingReview.value = true
  try {
    await request('scans', { method: 'POST', body: { assetId: scanAsset.value, type: scanType.value } })
    await load()
  } catch (e: any) {
    error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo registrar la solicitud.')
  } finally {
    savingReview.value = false
  }
}

function openReviewResolution(id: string) {
  error.value = ''
  reviewId.value = id
  reviewForm.status = ''
  reviewForm.notes = ''
}

async function resolveReview() {
  if (!reviewId.value || savingReview.value) return
  savingReview.value = true
  try {
    await request(`scans/${reviewId.value}/resolution`, { method: 'PATCH', body: { ...reviewForm } })
    reviewId.value = ''
    await load()
  } catch (e: any) {
    await load()
    error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo cerrar la solicitud.')
  } finally {
    savingReview.value = false
  }
}
function certificateDate(value: string) {
  return new Intl.DateTimeFormat(language.value, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value))
}

function closeCertificateForm() {
  certificateAsset.value = null
  certificatePem.value = ''
}

function openCertificateForm(asset: Asset) {
  closeFindingForm()
  showAssetForm.value = false
  error.value = ''
  certificateAsset.value = asset
  certificatePem.value = ''
}

async function saveCertificate() {
  if (!certificateAsset.value || savingCertificate.value) return
  savingCertificate.value = true
  error.value = ''
  try {
    await request(`assets/${certificateAsset.value.id}/certificate`, { method: 'POST', body: { pem: certificatePem.value } })
    closeCertificateForm()
    await load()
  } catch (e: any) {
    error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo registrar el certificado.')
  } finally {
    savingCertificate.value = false
  }
}

function openAssetForm(asset?: Asset) {
  closeFindingForm()
  closeCertificateForm()
  editAssetId.value = asset?.id ?? ''
  Object.assign(assetForm, {
    name: asset?.name ?? '',
    type: asset?.type ?? 'WEB',
    environment: asset ? asset.environment ?? '' : 'STAGING',
    url: asset?.url ?? '',
    owner: asset?.owner ?? '',
    authorizedScope: asset?.authorizedScope ?? '',
  })
  error.value = ''
  showAssetForm.value = true
}

async function saveAsset() {
  if (savingAsset.value) return
  savingAsset.value = true
  error.value = ''
  try {
    const { url, owner, authorizedScope, environment } = assetForm
    const details = { url, owner, authorizedScope, ...(environment.trim() ? { environment } : {}) }
    if (editAssetId.value) {
      await request(`assets/${editAssetId.value}/inventory`, { method: 'PATCH', body: details })
    } else {
      await request('assets', { method: 'POST', body: { ...details, name: assetForm.name, type: assetForm.type } })
    }
    showAssetForm.value = false
    await load()
  } catch (e: any) {
    error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo guardar la ficha.')
  } finally {
    savingAsset.value = false
  }
}
function closeFindingForm() {
  findingAsset.value = null
  Object.assign(findingForm, { title: '', severity: 'MEDIUM', evidence: '', impact: '', recommendation: '' })
}

function openFindingForm(asset: Asset) {
  showAssetForm.value = false
  closeCertificateForm()
  closeFindingForm()
  findingAsset.value = asset
  error.value = ''
}

async function saveFinding() {
  if (!findingAsset.value || savingFinding.value) return
  savingFinding.value = true
  error.value = ''
  try {
    await request(`assets/${findingAsset.value.id}/findings`, { method: 'POST', body: findingForm })
    closeFindingForm()
    statusFilter.value = ''
    overdueOnly.value = false
    tab.value = 'Findings'
  } catch (e: any) {
    error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo guardar el hallazgo.')
  } finally {
    savingFinding.value = false
  }
}

async function viewFinding(id: string) {
  const requestId = ++findingDetailRequest
  const currentSession = session.value
  const close = findingDetail.value?.id === id
  findingDetail.value = null
  verificationForm.result = ''
  verificationForm.notes = ''
  if (close) return
  const summary = findings.value.find(item => item.id === id)
  followUpForm.owner = summary?.owner ?? ''
  followUpForm.dueDate = summary?.dueDate ?? ''
  error.value = ''
  try {
    const [detail, verifications] = await Promise.all([
      request<Omit<FindingDetail, 'verifications'>>(`findings/${id}`),
      request<Verification[]>(`qa/${id}`),
    ])
    if (requestId === findingDetailRequest && currentSession === session.value) {
      findingDetail.value = { ...detail, verifications: verifications.filter(item => item.verified_at) }
    }
  } catch (e: any) {
    if (requestId === findingDetailRequest) error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo cargar el detalle.')
  }
}
async function saveFollowUp(id: string) {
  if (savingFollowUp.value) return
  const currentSession = session.value
  savingFollowUp.value = true
  error.value = ''
  try {
    const saved = await request<{ owner: string | null; dueDate: string | null }>(`findings/${id}/follow-up`, {
      method: 'PATCH', body: { owner: followUpForm.owner.trim() || null, dueDate: followUpForm.dueDate || null },
    })
    if (currentSession === session.value && findingDetail.value?.id === id) {
      followUpForm.owner = saved.owner ?? ''
      followUpForm.dueDate = saved.dueDate ?? ''
    }
    await load()
  } catch (e: any) {
    if (currentSession === session.value) error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo guardar el seguimiento.')
  } finally {
    savingFollowUp.value = false
  }
}

async function saveVerification(id: string) {
  if (savingVerification.value) return
  const currentSession = session.value
  savingVerification.value = true
  error.value = ''
  try {
    const result = await request<Verification>(`qa/${id}`, { method: 'POST', body: { ...verificationForm } })
    if (currentSession === session.value && findingDetail.value?.id === id) {
      findingDetail.value.verifications.unshift(result)
      verificationForm.result = ''
      verificationForm.notes = ''
    }
    await load()
  } catch (e: any) {
    await load()
    if (currentSession === session.value) error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo guardar la verificación.')
  } finally {
    savingVerification.value = false
  }
}
async function changeStatus(f:any) {
  try { await request(`findings/${f.id}/status`, { method:'PATCH', body:{ status: f.status } }); await load() }
  catch(e:any){ await load(); error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo cambiar estado.') }
}
async function createReport() {
  if (creatingReport.value) return
  creatingReport.value = true
  error.value = ''
  try {
    await request('reports', { method: 'POST', body: { name: `${translate('Reporte')} ${new Date().toLocaleString(language.value)}`, format: 'JSON' } })
    await load()
  } catch (e: any) {
    error.value = (language.value === 'es' && e?.data?.message) || translate('No se pudo generar el reporte.')
  } finally {
    creatingReport.value = false
  }
}
onMounted(async () => {
  if (localStorage.getItem('ghost-kd-language') === 'en') language.value = 'en'
  try {
    session.value = await request<Session>('auth/session')
    await load()
  } catch (e: any) {
    if (e.status !== 401) error.value = translate('No se pudo comprobar la sesión.')
  } finally {
    sessionReady.value = true
  }
})
watch(tab, load)
</script>

<style>
.language-picker { padding: 6px; border: 1px solid var(--line); border-radius: 6px; background: white; color: #173054; }
.workload { margin: 0; }
.workload > div { display: flex; justify-content: space-between; align-items: center; padding: 12px 0; border-bottom: 1px solid var(--line); }
.workload dd { margin: 0; font-weight: 700; }
.finding-overdue { color: var(--red, #b42318); font-weight: 700; }
.finding-detail { margin: 0 0 12px; padding: 12px 16px; background: var(--bg); border-radius: 8px; }
.finding-verifications li p { white-space: pre-wrap; overflow-wrap: anywhere; }
.finding-detail dt { font-weight: 600; }
.finding-detail dd { margin: 4px 0 10px; white-space: pre-wrap; overflow-wrap: anywhere; }
.report-download { color: var(--primary); font-weight: 600; white-space: nowrap; }
.inventory-form { align-items: end; flex-wrap: wrap; }
.inventory-form label { display: grid; gap: 5px; }
.inventory-form .scope-field { flex-basis: 100%; }
.inventory-form textarea { width: 100%; padding: 8px; border: 1px solid var(--line); border-radius: 7px; font: inherit; }
.inventory-entry > div { min-width: 0; overflow-wrap: anywhere; }
.inventory-scope { white-space: pre-wrap; }
.inventory-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.certificate-evidence { margin-top: 8px; padding-left: 9px; border-left: 2px solid var(--primary); }

.login { min-height: 100vh; display: grid; place-content: center; padding: 24px; }
.login form { display: grid; gap: 12px; width: min(360px, 90vw); }
.login h1 { margin: 0 0 8px; }
.login input { padding: 10px; border: 1px solid var(--line); border-radius: 7px; }
.sidebar-bottom button { margin-top: 10px; }

:root {
  --bg: #F5F7FB; --surface: #FFFFFF; --ink: #0A2540; --muted: #5B6B82;
  --line: #E3E9F2; --primary: #155EEF; --primary-dark: #0B4DFF; --navy: #0A2540;
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--ink); background: var(--bg);
}
* { box-sizing: border-box; } body { margin: 0; background: var(--bg); }
.app { min-height: 100vh; display: flex; }
.sidebar { width: 250px; background: var(--navy); color: white; padding: 24px 16px; display: flex; flex-direction: column; border-right: 1px solid #12325e; }
.brand { display:flex; align-items:center; gap:12px; padding: 8px; margin-bottom: 24px; }
.logo { width:40px; height:40px; border-radius:12px; display:grid; place-items:center; background: linear-gradient(135deg, #2E90FA, #155EEF); font-weight:800; font-size:20px; color:#fff; box-shadow: 0 4px 12px rgba(21,94,239,.35); }
.brand strong { display:block; letter-spacing:.4px; font-size:16px; } .brand span { display:block; color:#9DB4D0; font-size:12px; margin-top:2px; }
nav a { display:block; color:#C2D3E8; padding:11px 12px; border-radius:10px; margin:4px 0; font-size:14px; cursor:pointer; border:1px solid transparent; }
nav a.active, nav a:hover { background:#FFFFFF; color:var(--navy); border-color: var(--line); }
.sidebar-bottom { margin-top:auto; display:grid; gap:8px; color:#9DB4D0; font-size:12px; padding:8px; }
.sidebar-bottom select { background:#fff; color:var(--navy); border:1px solid var(--line); border-radius:10px; padding:9px; font-weight:600; }
main { flex:1; padding:34px 42px; max-width:1500px; }
header { display:flex; justify-content:space-between; align-items:center; margin-bottom:20px; gap:16px; }
.eyebrow { font-size:11px; font-weight:800; letter-spacing:1.6px; color:var(--primary); }
h1 { margin:6px 0; font-size:30px; color:var(--navy); } header p { margin:0; color:var(--muted); }
button { border:0; background:var(--primary); color:white; border-radius:10px; padding:11px 17px; font-weight:700; cursor:pointer; box-shadow: 0 2px 8px rgba(21,94,239,.25); }
button:hover { background: var(--primary-dark); }
button.secondary { background:#EAF0FE; color:var(--primary); margin-top:12px; box-shadow:none; }
.alert { background:#fff; color:#B42318; border:1px solid #FECDCA; border-left:4px solid #B42318; padding:12px 16px; border-radius:10px; margin-bottom:16px; }
.cards { display:grid; grid-template-columns:repeat(4,1fr); gap:16px; margin-bottom:20px; }
.card, .panel { background:var(--surface); border:1px solid var(--line); border-radius:14px; box-shadow: 0 1px 2px rgba(10,37,64,.05); }
.card { padding:20px; border-top:3px solid var(--primary); } .card span,.card small{display:block;color:var(--muted);} .card strong{display:block;font-size:32px;margin:10px 0 4px;color:var(--navy);} .card .danger{color:#B42318;}
.grid { display:grid; grid-template-columns:1.7fr 1fr; gap:20px; } .panel { padding:22px; margin-bottom:20px; }
.panel-head { display:flex; justify-content:space-between; margin-bottom:12px; } .panel-head h2{margin:0;font-size:17px;} .panel-head span{color:#98a2b3;font-size:12px;}
.finding { display:flex; justify-content:space-between; align-items:center; padding:12px 0; border-top:1px solid #eef0f3; gap:12px; }
.finding b{display:block;font-size:14px;} .finding small{color:#667085;display:block;margin-top:4px;}
.finding-right{display:flex;align-items:center;gap:10px;} .finding-right select{background:#f2f4f7;border:1px solid #e4e7ec;border-radius:8px;padding:6px;}
.badge{font-size:11px;font-weight:700;border-radius:999px;padding:5px 9px;background:#eef2ff;} .badge.high{background:#fff0e6;color:#b54708;} .badge.medium{background:#fffaeb;color:#b54708;} .badge.low{background:#ecfdf3;color:#027a48;} .badge.critical{background:#fef3f2;color:#b42318;}
.status{font-size:11px;color:#667085;} .form{display:flex;gap:10px;margin-bottom:14px;flex-wrap:wrap;} .form input,.form select{border:1px solid #e4e7ec;border-radius:8px;padding:10px;} 
@media(max-width:900px){.sidebar{display:none;}main{padding:22px;}.cards{grid-template-columns:repeat(2,1fr);}.grid{grid-template-columns:1fr;}}
</style>
