'use client';
import { Component, type ReactNode } from 'react';
import { downloadFile } from '../lib/fileDownload';

export default class ApplicationBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { console.error('Field Wheat Testing:', error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="app-recovery"><h1>Não foi possível abrir esta tela</h1><p>Os cadastros não foram apagados. Reabra a plataforma ou baixe uma cópia dos dados locais para recuperação.</p><button type="button" onClick={() => window.location.reload()}>Reabrir plataforma</button><button type="button" onClick={() => {
      const data = Object.fromEntries(Object.keys(localStorage).filter((key) => key.startsWith('field-wheat-') || key.startsWith('fwt-')).map((key) => [key, localStorage.getItem(key)]));
      downloadFile('field-wheat-recuperacao.json', new Blob([JSON.stringify({ version: 1, createdAt: new Date().toISOString(), data })], { type: 'application/json' }));
    }}>Baixar cópia dos dados locais</button><small>A cópia contém cadastros e metadados do navegador. A geometria completa dos croquis e os arquivos de fotos ficam no armazenamento local.</small></main>;
  }
}
