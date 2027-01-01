import { getFunctions, httpsCallable } from 'firebase/functions';

const URL_LIFETIME_MS = 60000;

// Las facturas son privadas en Drive: el servidor comprueba quién la pide y devuelve el PDF.
// Se descarga en vez de abrirse en otra pestaña porque, tras esperar al servidor, el móvil
// bloquea las ventanas nuevas.
export async function downloadOfficialInvoice(invoiceId) {
  const getOfficialInvoicePdf = httpsCallable(
    getFunctions(undefined, 'us-central1'),
    'getOfficialInvoicePdf'
  );
  const { data } = await getOfficialInvoicePdf({ invoiceId });

  const bytes = Uint8Array.from(atob(data.base64), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = data.fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), URL_LIFETIME_MS);
}
