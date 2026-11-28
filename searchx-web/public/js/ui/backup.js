// Réglages → Données → Sauvegarde en ligne (2.8): encrypted on the phone, kept on the user's server.
import { html, useState } from '../../vendor/preact-htm.mjs';
import { Icon } from './icons.js';
import { Sheet, Switch, Spinner } from './common.js';
import { closeSheet, toast, openSheet } from '../state.js';
import { backupInfo, createBackup, backupNow, restoreBackup, deleteBackup, setAutoBackup, formatCode, sinceLabel } from '../lib/backup.js';
import { formatBytes } from '../lib/offline.js';
import { haptic } from '../lib/haptics.js';

function CodeBox({ code }) {
  const copy = async () => {
    haptic();
    try { await navigator.clipboard.writeText(code); toast('Code copié'); } catch { toast('Sélectionne le code pour le copier.'); }
  };
  return html`<div class="copy-field backup-code"><code>${code}</code>
    <button type="button" class="btn small ghost" onClick=${copy}><${Icon} name="copy" size=${15} /> Copier</button></div>`;
}

function Restore({ onDone }) {
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const go = async () => {
    haptic();
    setBusy(true);
    setMsg('');
    try {
      const r = await restoreBackup(code, pw);
      toast(`Restauré : ${r.favorites} favoris, ${r.playlists} playlists`);
      onDone?.();
    } catch (e) {
      setMsg(e.message || 'Restauration impossible.');
    } finally {
      setBusy(false);
    }
  };
  return html`<div class="backup-block">
    <label class="field-label">Code de la sauvegarde</label>
    <input class="field" type="text" placeholder="ABCD-EFGH-…" value=${code} onInput=${e => setCode(e.currentTarget.value)}
      autocapitalize="characters" autocorrect="off" spellcheck="false" />
    <label class="field-label">Mot de passe</label>
    <input class="field" type="password" value=${pw} onInput=${e => setPw(e.currentTarget.value)} autocomplete="current-password" />
    ${msg && html`<p class="bad relay-msg">${msg}</p>`}
    <div class="sheet-buttons col">
      <button type="button" class="btn ghost" disabled=${busy || !code.trim() || !pw} onClick=${go}>
        ${busy ? html`<${Spinner} size=${16} />` : html`<${Icon} name="download" size=${16} />`} Restaurer (ajoute à ce qui est ici)</button>
    </div>
  </div>`;
}

export function BackupSheet() {
  const [info, setInfo] = useState(backupInfo);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [made, setMade] = useState('');
  const [restoreOpen, setRestoreOpen] = useState(false);
  const refresh = () => setInfo(backupInfo());

  const create = async () => {
    haptic();
    if (pw !== pw2) { setMsg('Les deux mots de passe ne sont pas pareils.'); return; }
    setBusy(true);
    setMsg('');
    try {
      setMade(await createBackup(pw));
      setPw(''); setPw2('');
      refresh();
    } catch (e) {
      setMsg(e.message || 'Sauvegarde impossible.');
    } finally {
      setBusy(false);
    }
  };
  const now = async () => {
    haptic();
    setBusy(true);
    setMsg('');
    try { await backupNow(); toast('Sauvegardé'); } catch (e) { setMsg(e.message || 'Sauvegarde impossible.'); } finally { setBusy(false); refresh(); }
  };

  return html`<${Sheet} title="Sauvegarde en ligne" onClose=${closeSheet} tall>${close => html`
    <p class="sheet-text">Favoris, playlists, historique, abonnements, épingles et contenu masqué sont <b>chiffrés sur ce téléphone</b> avec ton mot de passe, puis gardés sur ton serveur SearchX, qui ne peut pas les lire. Pour les retrouver (nouvelle icône, autre iPhone) : le code + le mot de passe.</p>
    ${made && html`<div class="backup-made">
      <p><b>Note ce code</b> (Notes, Mots de passe…) : sans lui et ton mot de passe, personne ne peut lire la sauvegarde, pas même toi.</p>
      <${CodeBox} code=${made} />
    </div>`}
    ${info ? html`
      ${!made && html`<label class="field-label">Code de ta sauvegarde</label><${CodeBox} code=${formatCode(info.id)} />`}
      <div class="options">
        <div class="option static"><${Icon} name="cloud" size=${20} /><span class="grow">Dernière sauvegarde
          <small>${sinceLabel(info.at)}${info.size ? ` · ${formatBytes(info.size)}` : ''}${info.error ? ` · échec : ${info.error}` : ''}</small></span>
          <button type="button" class="btn small" disabled=${busy} onClick=${now}>${busy ? html`<${Spinner} size=${15} />` : 'Maintenant'}</button></div>
        <div class="option static"><${Icon} name="refresh" size=${20} /><span class="grow">Sauvegarde automatique<small>Après chaque changement (toutes les 3 min au plus)</small></span>
          <${Switch} checked=${Boolean(info.auto)} onChange=${v => { setAutoBackup(v); refresh(); }} label="Sauvegarde automatique" /></div>
      </div>
      ${msg && html`<p class="bad relay-msg">${msg}</p>`}
      <div class="sheet-buttons col">
        <button type="button" class="btn ghost" onClick=${() => { haptic(); setRestoreOpen(!restoreOpen); }}>${restoreOpen ? 'Fermer' : 'Restaurer une sauvegarde…'}</button>
      </div>
      ${restoreOpen && html`<${Restore} onDone=${() => { refresh(); close(); }} />`}
      <button type="button" class="text-btn danger-text backup-stop" onClick=${() => openSheet('confirm', {
        title: 'Arrêter la sauvegarde en ligne ?', text: 'La sauvegarde est effacée du serveur. Ce qui est sur ce téléphone reste.',
        confirm: 'Effacer la sauvegarde en ligne', onConfirm: async () => { try { await deleteBackup(); toast('Sauvegarde en ligne effacée'); } catch (e) { toast(e.message); } }
      })}>Arrêter et effacer la sauvegarde en ligne</button>
    ` : html`
      <h4 class="follow-head">Créer la sauvegarde</h4>
      <label class="field-label">Mot de passe (8 caractères au moins)</label>
      <input class="field" type="password" value=${pw} onInput=${e => setPw(e.currentTarget.value)} autocomplete="new-password" />
      <label class="field-label">Encore une fois</label>
      <input class="field" type="password" value=${pw2} onInput=${e => setPw2(e.currentTarget.value)} autocomplete="new-password" />
      ${msg && html`<p class="bad relay-msg">${msg}</p>`}
      <div class="sheet-buttons col">
        <button type="button" class="btn" disabled=${busy || pw.length < 8 || !pw2} onClick=${create}>
          ${busy ? html`<${Spinner} size=${16} />` : html`<${Icon} name="cloud" size=${16} />`} Chiffrer et sauvegarder</button>
      </div>
      <h4 class="follow-head">Déjà une sauvegarde ?</h4>
      <${Restore} onDone=${() => { refresh(); close(); }} />
    `}
    <p class="sheet-hint">Chiffrement AES-256, clé tirée du mot de passe sur l'iPhone (PBKDF2). Le mot de passe ne quitte jamais le téléphone.</p>
  `}<//>`;
}
