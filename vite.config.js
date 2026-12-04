import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { loadBrand } = require('./scripts/brand.js');
const { brand, errors } = loadBrand(resolve(__dirname, 'brand.config.json'));
if (errors.length) throw new Error(errors.join('\n'));
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

export default defineConfig({
  root: 'public',
  plugins: [{
    name: 'brand-html',
    transformIndexHtml(html) {
      let result = brand.tagline ? html : html.replace(/<p\b[^>]*>%BRAND_TAGLINE%<\/p>/g, '');
      result = result.replaceAll('%BRAND_NAME%', escapeHtml(brand.name))
        .replaceAll('%BRAND_TAGLINE%', escapeHtml(brand.tagline))
        .replaceAll('%BRAND_LOGO%', escapeHtml(brand.logo))
        .replaceAll('%BRAND_PRIMARY_COLOR%', brand.primaryColor);
      if (!brand.contactEmail) result = result.replace(/ · <a href="mailto:%BRAND_CONTACT%">%BRAND_CONTACT%<\/a>/g, '');
      result = result.replaceAll('%BRAND_CONTACT%', escapeHtml(brand.contactEmail));
      if (!brand.logo) result = result.replace(/<img\b[^>]*src="\/"[^>]*>/g, escapeHtml(brand.name));
      return result.replace('</head>', `<style>:root{--t-marca:${brand.primaryColor};--t-acento:${brand.accentColor}}</style></head>`);
    }
  }],
  build: {
    outDir: '../dist',
    target: ['chrome87', 'edge88', 'firefox78', 'safari14'],
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'public/index.html'),
        login: resolve(__dirname, 'public/login.html'),
        forgotPassword: resolve(__dirname, 'public/forgot-password.html'),
        setPassword: resolve(__dirname, 'public/set-password.html'),
        completarRegistro: resolve(__dirname, 'public/completar-registro.html'),
        guide: resolve(__dirname, 'public/guide.html'),
        manager: resolve(__dirname, 'public/manager.html'),
        managerAssignments: resolve(__dirname, 'public/manager-assignments.html'),
        managerGuides: resolve(__dirname, 'public/manager-guides.html'),
        managerInvoices: resolve(__dirname, 'public/manager-invoices.html'),
        managerInbox: resolve(__dirname, 'public/manager-inbox.html'),
        managerUnassignedTours: resolve(__dirname, 'public/manager-unassigned-tours.html'),
        managerVendors: resolve(__dirname, 'public/manager-vendors.html'),
        guideTrades: resolve(__dirname, 'public/guide-trades.html'),
        myInvoices: resolve(__dirname, 'public/my-invoices.html'),
        tourDetails: resolve(__dirname, 'public/tour-details.html')
      }
    }
  }
});
