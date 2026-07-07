const { HUB3, PDF417 } = require('pdf417-generator');
const { PNG } = require('pngjs');

// Funkcija za uklanjanje hrvatskih dijakritičkih znakova (č, ć, ž, š, đ)
function ukloniKvacice(str) {
  if (!str) return '';
  const mapa = {
    'č': 'c', 'ć': 'c', 'ž': 'z', 'š': 's', 'đ': 'd',
    'Č': 'C', 'Ć': 'C', 'Ž': 'Z', 'Š': 'S', 'Đ': 'D'
  };
  return String(str).replace(/[čćžšđČĆŽŠĐ]/g, m => mapa[m]);
}

// Pomoćna funkcija za crtanje PNG slike barkoda
function generatePngBarcode(text) {
  const rects = [];
  const mockCanvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      scale: () => {},
      fillRect: (x, r, w, h) => {
        rects.push({ x, y: r, w, h });
      }
    })
  };

  PDF417.draw(text, mockCanvas, 2, -1, 1, '#000000');

  const paddingX = 10;
  const paddingY = 10;
  const width = Math.ceil(mockCanvas.width) + (paddingX * 2);
  const height = Math.ceil(mockCanvas.height) + (paddingY * 2);
  const png = new PNG({ width, height });

  // Bijela pozadina
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 255;
    png.data[i + 1] = 255;
    png.data[i + 2] = 255;
    png.data[i + 3] = 255;
  }

  // Crni kvadratići barkoda
  for (const rect of rects) {
    const rx = Math.round(rect.x) + paddingX;
    const ry = Math.round(rect.y) + paddingY;
    const rw = Math.round(rect.w);
    const rh = Math.round(rect.h);

    for (let y = ry; y < ry + rh; y++) {
      if (y < 0 || y >= height) continue;
      for (let x = rx; x < rx + rw; x++) {
        if (x < 0 || x >= width) continue;
        const idx = (y * width + x) * 4;
        png.data[idx] = 0;
        png.data[idx + 1] = 0;
        png.data[idx + 2] = 0;
        png.data[idx + 3] = 255;
      }
    }
  }
  return PNG.sync.write(png);
}

// Glavna Vercel Serverless funkcija
module.exports = (req, res) => {
  // CORS zaštita
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const {
      amount, payerName, payerAddress, payerCity,
      recipientName, recipientAddr, recipientCity,
      iban, model, callNumber, purposeCode, description,
      oib_djeteta, ime_djeteta, prezime_djeteta, trenutna_svrha_uplate
    } = req.query;

    // 1. Iznos
    let finalAmount = String(amount || '10.00').trim().replace(/,/g, '.').replace(/[^\d.-]/g, '');
    if (finalAmount === '' || finalAmount.includes('{{')) finalAmount = '10.00';
    finalAmount = parseFloat(finalAmount).toFixed(2);

    // 2. IBAN
    let finalIban = String(iban || '').toUpperCase().replace(/\s/g, '');
    if (!/^HR\d{19}$/.test(finalIban)) finalIban = 'HR1234567890123456789';

    // 3. Generiranje Poziva na broj na temelju OIB-a djeteta
    let callNumberVal = callNumber ? String(callNumber).trim() : '99';
    let modelVal = model ? String(model).toUpperCase().trim() : 'HR00';

    if (oib_djeteta && String(oib_djeteta).trim() !== '' && !String(oib_djeteta).includes('{{')) {
      const cleanOib = String(oib_djeteta).replace(/\D/g, '');
      const last6 = cleanOib.slice(-6).padStart(6, '0');
      const now = new Date();
      const currentMonth = String(now.getMonth() + 1).padStart(2, '0');
      const currentYear = now.getFullYear();
      callNumberVal = `${last6}-${currentMonth}-${currentYear}`;
      modelVal = 'HR00';
    }

    // 4. Generiranje opisa plaćanja
    let descriptionVal = 'Uplata clanarine';
    if (ime_djeteta || prezime_djeteta || trenutna_svrha_uplate) {
      const p1 = ime_djeteta && !String(ime_djeteta).includes('{{') ? String(ime_djeteta).trim() : '';
      const p2 = prezime_djeteta && !String(prezime_djeteta).includes('{{') ? String(prezime_djeteta).trim() : '';
      const p3 = trenutna_svrha_uplate && !String(trenutna_svrha_uplate).includes('{{') ? String(trenutna_svrha_uplate).trim() : '';
      const combined = `${p1} ${p2} ${p3}`.trim().replace(/\s+/g, ' ');
      if (combined) descriptionVal = combined;
    } else if (description && !String(description).includes('{{')) {
      descriptionVal = String(description).trim();
    }

    // Formatiranje podataka za biblioteku (Sada svuda primjenjujemo ukloniKvacice)
    const paymentData = {
      amount: finalAmount,
      payerName: ukloniKvacice(String(payerName || 'Uplatitelj')).substring(0, 30),
      payerAddress: ukloniKvacice(String(payerAddress || 'Adresa')).substring(0, 27),
      payerCity: ukloniKvacice(String(payerCity || 'Grad')).substring(0, 27),
      recipientName: ukloniKvacice(String(recipientName || 'Primatelj')).substring(0, 25),
      recipientAddr: ukloniKvacice(String(recipientAddr || 'Adresa')).substring(0, 25),
      recipientCity: ukloniKvacice(String(recipientCity || 'Grad')).substring(0, 27),
      iban: finalIban,
      model: modelVal,
      callNumber: callNumberVal.substring(0, 22),
      purposeCode: String(purposeCode || 'OTHR').substring(0, 4),
      description: ukloniKvacice(descriptionVal).substring(0, 35)
    };

    const formattedText = HUB3.format(paymentData);
    const pngBuffer = generatePngBarcode(formattedText);

    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Content-Type', 'image/png');
    res.status(200).send(pngBuffer);

  } catch (error) {
    console.error(error);
    const png = new PNG({ width: 350, height: 120 });
    for (let i = 0; i < png.data.length; i += 4) {
      png.data[i] = 254; png.data[i+1] = 242; png.data[i+2] = 242; png.data[i+3] = 255;
    }
    res.setHeader('Content-Type', 'image/png');
    res.status(200).send(PNG.sync.write(png));
  }
};
