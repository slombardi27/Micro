// Hash SHA-256 de tu PIN (ejemplo actual corresponde a "2580")
//const PIN_HASH_CORRECTO = '9c56cc51b374c3ba189210d5b6d4bf57790d351c96c47c02190ecf1e430635ab';
const PIN_HASH_CORRECTO = 'ed946f65d2c785d90e827c5ffd879ce3b49c68d4c88013074176a7e73bc58bcf';
const LONGITUD_PIN = 4;

// Configuración del Broker MQTT
const brokerUrl = 'wss://tu-cluster.s1.eu.hivemq.cloud:8884/mqtt';
const mqttOptions = {
  username: 'usuario_web',
  password: 'password_web',
  clientId: 'iPhone_Web_' + Math.random().toString(16).substr(2, 6),
  clean: true,
  reconnectPeriod: 3000
};

const topicComando = 'casa/comando';
const topicEstado  = 'casa/estado';

// Lista de dispositivos (deben coincidir los 'id' con el ESP32)
const DISPOSITIVOS = [
  { id: 'luz_living', nombre: 'Luz Living', tipo: 'switch' },
  { id: 'luz_patio',  nombre: 'Luz Patio',  tipo: 'switch' },
  { id: 'porton',     nombre: 'Portón',     tipo: 'pulse'  }
];

// Referencias DOM
const lockScreen  = document.getElementById('lockScreen');
const appContent  = document.getElementById('appContent');
const dots        = document.querySelectorAll('.dot');
const statusEl    = document.getElementById('conexion');
const contenedor  = document.getElementById('contenedorDispositivos');
const btnBloquear = document.getElementById('btnBloquear');

let pinIngresado = '';
let pinActivo = sessionStorage.getItem('domotica_pin') || '';
let intentosFallidos = 0;
let bloqueadoHasta = 0;
let client = null;
let estadosActuales = {};

// --- RENDERIZADO DINÁMICO DE BOTONES ---

function crearInterfazDispositivos() {
  contenedor.innerHTML = '';
  DISPOSITIVOS.forEach(dev => {
    const card = document.createElement('div');
    card.className = 'card';

    const titulo = document.createElement('h3');
    titulo.textContent = dev.nombre;

    const btn = document.createElement('button');
    btn.id = `btn_${dev.id}`;
    btn.className = 'btn-control off';
    btn.disabled = true;
    btn.textContent = 'Cargando...';

    btn.addEventListener('click', () => enviarOrden(dev));

    card.appendChild(titulo);
    card.appendChild(btn);
    contenedor.appendChild(card);
  });
}

function enviarOrden(dev) {
  const btn = document.getElementById(`btn_${dev.id}`);
  btn.disabled = true;
  btn.textContent = 'Enviando...';

  let cmd = '';
  if (dev.tipo === 'pulse') {
    cmd = 'PULSE';
  } else {
    const encendido = estadosActuales[dev.id] === true;
    cmd = encendido ? 'OFF' : 'ON';
  }

  const payload = JSON.stringify({
    pin: pinActivo,
    id: dev.id,
    cmd: cmd
  });

  client.publish(topicComando, payload);
}

function actualizarBotones() {
  DISPOSITIVOS.forEach(dev => {
    const btn = document.getElementById(`btn_${dev.id}`);
    if (!btn) return;

    const activo = estadosActuales[dev.id] === true;
    btn.disabled = false;

    if (dev.tipo === 'pulse') {
      if (activo) {
        btn.textContent = 'ACCIONANDO...';
        btn.className = 'btn-control on';
        btn.disabled = true;
      } else {
        btn.textContent = 'ABRIR / CERRAR';
        btn.className = 'btn-control pulse';
      }
    } else {
      if (activo) {
        btn.textContent = 'ENCENDIDA';
        btn.className = 'btn-control on';
      } else {
        btn.textContent = 'APAGADA';
        btn.className = 'btn-control off';
      }
    }
  });
}

// --- LÓGICA DE SEGURIDAD (PIN) ---

async function sha256(texto) {
  const data = new TextEncoder().encode(texto);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hashBuffer)]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

function actualizarPuntos(error = false) {
  dots.forEach((dot, idx) => {
    dot.classList.remove('filled', 'error');
    if (error) dot.classList.add('error');
    else if (idx < pinIngresado.length) dot.classList.add('filled');
  });
}

async function verificarPin() {
  const hashIngresado = await sha256(pinIngresado);
  if (hashIngresado === PIN_HASH_CORRECTO) {
    intentosFallidos = 0;
    pinActivo = pinIngresado;
    sessionStorage.setItem('domotica_pin', pinActivo);
    desbloquearApp();
  } else {
    intentosFallidos++;
    actualizarPuntos(true);
    if (intentosFallidos >= 3) {
      bloqueadoHasta = Date.now() + 30000;
      alert('Demasiados intentos. Esperá 30 segundos.');
    }
    setTimeout(() => {
      pinIngresado = '';
      actualizarPuntos(false);
    }, 400);
  }
}

document.querySelectorAll('.key[data-num]').forEach(btn => {
  btn.addEventListener('click', () => {
    if (Date.now() < bloqueadoHasta) return;
    if (pinIngresado.length < LONGITUD_PIN) {
      pinIngresado += btn.dataset.num;
      actualizarPuntos();
      if (pinIngresado.length === LONGITUD_PIN) verificarPin();
    }
  });
});

document.getElementById('btnBorrar').addEventListener('click', () => {
  pinIngresado = pinIngresado.slice(0, -1);
  actualizarPuntos();
});

btnBloquear.addEventListener('click', () => {
  sessionStorage.removeItem('domotica_pin');
  pinActivo = '';
  if (client) client.end();
  pinIngresado = '';
  actualizarPuntos();
  appContent.classList.add('hidden');
  lockScreen.classList.remove('hidden');
});

function desbloquearApp() {
  lockScreen.classList.add('hidden');
  appContent.classList.remove('hidden');
  crearInterfazDispositivos();
  iniciarMQTT();
}

// --- LÓGICA MQTT ---

function iniciarMQTT() {
  client = mqtt.connect(brokerUrl, mqttOptions);

  client.on('connect', () => {
    statusEl.textContent = 'Conectado';
    statusEl.style.color = '#4caf50';
    client.subscribe(topicEstado);
  });

  client.on('reconnect', () => {
    statusEl.textContent = 'Reconectando...';
    statusEl.style.color = '#ff9800';
  });

  client.on('error', () => {
    statusEl.textContent = 'Error de conexión';
    statusEl.style.color = '#f44336';
  });

  client.on('message', (topic, message) => {
    if (topic === topicEstado) {
      try {
        estadosActuales = JSON.parse(message.toString());
        actualizarBotones();
      } catch (e) {
        console.error('Error parseando estado JSON', e);
      }
    }
  });
}

if (pinActivo.length === LONGITUD_PIN) {
  desbloquearApp();
}
