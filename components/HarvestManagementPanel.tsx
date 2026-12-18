'use client';

import { useState } from 'react';
import type { Harvest, HarvestStatus, NetworkLocation } from '../domain/types';
import { rhaName } from '../lib/rha';

export default function HarvestManagementPanel({ harvests, activeId, previous, locations, onCreate, onSelect, onStatus }: {
  harvests: Harvest[]; activeId: string; previous?: Harvest; locations: NetworkLocation[];
  onCreate: (name: string, locationIds: string[], clonePlanning: boolean) => void;
  onSelect: (id: string) => void; onStatus: (id: string, status: HarvestStatus) => void;
}) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [clone, setClone] = useState(false);
  return <section className="harvest-management">
    <form className="card new-harvest-card" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      onCreate(String(data.get('harvestName') ?? ''), chosen, clone);
    }}>
      <h2>Criar safra</h2><label>Nome da safra<input name="harvestName" required placeholder="Safra 2027" /></label>
      <fieldset className="harvest-site-selection"><legend>Locais da última safra{previous ? ' · ' + previous.name : ''}</legend>
        {locations.length ? <><label className="clone-option"><input type="checkbox" checked={chosen.length === locations.length} onChange={(event) => setChosen(event.target.checked ? locations.map(({ id }) => id) : [])} />Selecionar todos</label>
          {locations.map((location) => <label className="clone-option" key={location.id}>
            <input type="checkbox" checked={chosen.includes(location.id)} onChange={(event) => setChosen((current) => event.target.checked ? [...current, location.id] : current.filter((id) => id !== location.id))} />
            <span><b>{location.name}</b><small>{location.city} · {rhaName(location.rha || location.region) || 'RHA a definir'}</small><small>{location.lat.toFixed(6)}, {location.lng.toFixed(6)}</small></span>
          </label>)}</> : <p>Nenhum local cadastrado na última safra.</p>}
      </fieldset>
      <label className="clone-option"><input type="checkbox" checked={clone && chosen.length > 0} disabled={!chosen.length} onChange={(event) => setClone(event.target.checked)} /><span>Copiar também os ensaios e as visitas previstas dos locais selecionados</span></label>
      <button className="primary-button">Criar safra</button>
    </form>
    <section className="card harvest-history"><div className="card-head"><h2>Histórico de safras</h2></div>{harvests.map((harvest) => <article key={harvest.id} className={harvest.id === activeId ? 'active' : ''}>
      <button type="button" onClick={() => onSelect(harvest.id)}><span><b>{harvest.name}</b><small>{harvest.updatedAt ? 'Atualizada em ' + new Date(harvest.updatedAt).toLocaleDateString('pt-BR') : 'Sem atualização'}</small></span><strong>{harvest.quality}/100</strong><em>{harvest.status}</em></button>
      {harvest.id === activeId && <button className="secondary-button" type="button" onClick={() => onStatus(harvest.id, harvest.status === 'Ativa' ? 'Encerrada' : 'Ativa')}>{harvest.status === 'Ativa' ? 'Encerrar e bloquear registros' : 'Reabrir como ativa'}</button>}
    </article>)}</section>
  </section>;
}
