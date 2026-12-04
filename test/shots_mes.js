// Selector de mes en "Últimos": navegar meses, totales, buscador combinado y volver.
const { chromium } = require('playwright');

(async () => {
  const b = await chromium.launch(require('./navegador.js'));
  const ctx = await b.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, locale: 'es-AR',
  });
  const p = await ctx.newPage();
  const errores = [];
  p.on('pageerror', e => errores.push('PAGEERROR: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errores.push('CONSOLE: ' + m.text()); });

  await p.goto('http://localhost:8099/');
  await p.evaluate(() => {
    localStorage.setItem('g.url', 'http://localhost:8099/api');
    localStorage.setItem('g.key', 'demo');
  });
  await p.reload();
  await p.waitForTimeout(1400);

  await p.click('.tab[data-p="ultimos"]');
  await p.waitForTimeout(1100);
  const leer = () => p.evaluate(() => ({
    nombre: document.getElementById('mesNombre').textContent,
    sigVisible: getComputedStyle(document.getElementById('mesSig')).visibility,
    resumen: !!document.querySelector('.resMes'),
    gastos: (document.querySelector('.resMes .tot b') || {}).textContent || '',
    items: document.querySelectorAll('#lista .item').length,
    desbordeH: document.documentElement.scrollWidth > 390
  }));

  const inicio = await leer();
  await p.screenshot({ path: 'shots/m1-ultimos.png' });

  await p.click('#mesAnt');
  await p.waitForTimeout(1500);
  const uno = await leer();
  await p.screenshot({ path: 'shots/m2-mes-anterior.png' });

  await p.click('#mesAnt');
  await p.waitForTimeout(600);
  const dos = await leer();

  await p.fill('#buscarMov', 'super');
  await p.waitForTimeout(500);
  const buscando = await leer();
  await p.fill('#buscarMov', '');

  await p.click('#mesSig');
  await p.waitForTimeout(400);
  await p.click('#mesSig');
  await p.waitForTimeout(600);
  const vuelta = await leer();

  await b.close();
  console.log('Inicio        :', JSON.stringify(inicio));
  console.log('Mes anterior  :', JSON.stringify(uno));
  console.log('Dos meses     :', JSON.stringify(dos));
  console.log('Con búsqueda  :', JSON.stringify(buscando));
  console.log('Vuelta ›  ›   :', JSON.stringify(vuelta));
  console.log(errores.length ? '\nERRORES:\n' + errores.join('\n') : '\nSin errores de consola ✅');
})();
