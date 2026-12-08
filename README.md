# GHOST KD

Security. Visibility. Control.

GHOST KD es un security-center fundacional: frontend **Nuxt 3 + Quasar**, backend **NestJS**, **PostgreSQL**, **Docker Compose**, permisos por sesión, assets, scans, findings, risk scoring, audit logs, reports y verificación de correcciones.

## Requisitos
- Docker Desktop + Docker Compose
- Node.js 20+ (solo si corres fuera de Docker)

## Arranque rápido con Docker
1. Copia `.env.example` a `.env`.
2. Desde esta carpeta: `docker compose up --build`
3. Frontend: http://localhost:3000
4. Backend: http://localhost:3001/api/v1/health — Meta: http://localhost:3001/api/v1/meta
5. PostgreSQL: localhost:5432

El navegador usa `/api/v1` desde el mismo origen del panel. Nuxt reenvía las solicitudes a NestJS. En Docker, PostgreSQL inicia el esquema desde `db/schema.sql` cuando el volumen es nuevo. Si usas una base externa, aplica el esquema antes de iniciar el backend. El backend aplica la migración de acceso al arrancar, también sobre volúmenes existentes. El inicio de sesión requiere PostgreSQL.

Las solicitudes de revisión se gestionan manualmente. La ejecución automática de escaneos y la conexión con proveedores de IA quedan pendientes.

## Cuentas y roles

La primera cuenta se crea desde una terminal Bash con acceso a Docker. La contraseña debe tener entre 14 y 256 caracteres y se entrega por entrada estándar.

```bash
read -rs -p 'Contraseña inicial: ' clave && printf '\n'
printf '%s\n' "$clave" | docker compose exec -T backend node dist/manage-user.js upsert admin@equipo.example ADMIN
unset clave
```

Usa el mismo comando con un correo distinto para dar de alta a una persona o con un correo existente para restablecer su contraseña. `upsert` reemplaza la contraseña y los roles, reactiva la cuenta y revoca sus sesiones. Se pueden asignar varios roles escribiéndolos separados por espacios. El comando `node dist/manage-user.js disable correo` desactiva una cuenta y revoca sus sesiones.

| Rol | Acceso |
| --- | --- |
| `ADMIN` | Gestionar roles y desactivar cuentas desde Usuarios. Leer auditoría. |
| `ANALYST` | Gestionar activos, solicitudes de análisis, estados de hallazgos y registros de reportes. |
| `AUDITOR` | Consultar auditoría, detalles e historial de hallazgos, reportes y QA. |
| `VIEWER` | Consultar el tablero, los activos y el resumen de hallazgos. |

Todos los usuarios autenticados ven el tablero, el inventario y el resumen de hallazgos del equipo. Los roles se combinan. El inicio de sesión crea una sesión de ocho horas mediante una cookie HttpOnly. Para uso interno fuera de localhost, sirve el panel mediante HTTPS y configura `SESSION_COOKIE_SECURE=true`.

## Inventario de activos

Desde **Assets**, un analista puede registrar sitios web, aplicaciones, tiendas y otros activos, y actualizar su ficha posteriormente. La URL admite HTTP y HTTPS. El responsable y el alcance autorizado son campos opcionales de inventario. El alcance documenta dominios, rutas y exclusiones acordadas. Las fichas anteriores siguen disponibles con sus datos previos.

### Evidencia de certificados TLS

En la ficha de un activo con URL, un analista puede pegar un certificado público PEM con **Registrar TLS**. El panel muestra si su nombre alternativo corresponde al host registrado y clasifica su vigencia, con un aviso a 30 días del vencimiento. Se conservan fechas, huella, host, coincidencia y la auditoría de la carga. Si cambia la URL de la ficha, la evidencia anterior se marca para actualización.

La comprobación usa el archivo aportado. La cadena de confianza y el certificado servido en línea quedan fuera de esta verificación.

## Hallazgos manuales

Desde **Assets**, un analista puede seleccionar **Nuevo hallazgo** en la ficha de un activo e indicar título, severidad, evidencia, impacto y recomendación. El hallazgo se registra en estado `NEW`, cuenta en el tablero y se incluye en los reportes nuevos. Los analistas y auditores pueden consultar los detalles desde **Findings**. La auditoría identifica a quien lo registró.

## Seguimiento de hallazgos

El analista puede registrar en **Findings** la persona o el equipo responsable y una fecha objetivo. Un hallazgo se considera vencido a partir del día posterior a esa fecha en UTC si su estado sigue abierto. El filtro **Solo vencidos** se puede combinar con el de estado. Los cambios quedan en auditoría y los nuevos reportes JSON incluyen responsable y fecha.

## Verificación de correcciones

En **Findings**, abre el detalle de un hallazgo en `FIXED` o `RETEST` para registrar un resultado con observaciones. Un resultado satisfactorio mueve el hallazgo a `RESOLVED`. Una corrección insuficiente lo devuelve a `IN_PROGRESS`. Se guardan el resultado, la persona que lo verificó, la fecha y el cambio de estado. Analistas y auditores pueden consultar las verificaciones. Los reportes nuevos incluyen el resultado y la fecha de cada verificación.

## Solicitudes de revisión

En **Scans**, un analista puede registrar una solicitud para un activo y cerrarla como completada o cancelada con observaciones. El panel muestra las revisiones pendientes, las correcciones por verificar y los hallazgos vencidos. El cierre de una solicitud queda registrado en auditoría.

## Reportes

En **Reports**, un analista puede generar un archivo JSON con una instantánea del inventario, los hallazgos y los metadatos TLS. Los analistas y auditores pueden descargar el archivo guardado. Los cambios posteriores se reflejan al generar otro reporte. Los registros anteriores sin archivo siguen visibles. La exportación disponible es JSON.

## API principal (prefijo `/api/v1`)

- `GET /health` — salud del backend, público.
- `POST /auth/login`, `GET /auth/session`, `POST /auth/logout` — inicio, consulta y cierre de sesión.
- `GET /dashboard`, `GET /assets`, `GET /findings`, `GET /certificates`, `GET /meta` — acceso autenticado.
- `GET /findings/:id`, `GET /scans`, `GET /reports`, `GET /reports/:id/download`, `GET /qa/:findingId` — analista o auditor.
- `POST /assets`, `POST /assets/:id/findings`, `POST /qa/:findingId`, `POST /assets/:id/certificate`, `PATCH /assets/:id/inventory`, `PATCH /findings/:id/follow-up`, `PATCH /findings/:id/status`, `POST /scans`, `PATCH /scans/:id/resolution`, `POST /reports`, `POST /intelligence/analyze` — analista.
- `GET /audit` — administrador o auditor.
- `GET /users`, `PATCH /users/:id` — administrador.

Las solicitudes de escritura requieren la cabecera `x-ghost-request: 1`. Las rutas protegidas usan la cookie de sesión.

Estados: `NEW → CONFIRMED → IN_PROGRESS → FIXED → RETEST → RESOLVED` (alt: `FALSE_POSITIVE`, `ACCEPTED_RISK`).

## Desarrollo local (sin Docker)
```bash
# Backend
cd backend && npm ci --include=dev && npm test
# Configura DATABASE_URL y usa SESSION_COOKIE_SECURE=false solo para HTTP local.
npm start

# Frontend
cd frontend && npm ci && npm run dev
```

## OpenCode
Este repo incluye `opencode.json` + `AGENTS.md`. En tu laptop:
```bash
cd ghost-kd-security-center
opencode
# /init ya hecho — usa /connect para tu provider, TAB para Plan/Build
```

## Seguridad
Ver `docs/SECURITY.md`. No apuntes scans activos a sistemas sin autorización y alcance definido. Nunca subas `.env` ni keys.
