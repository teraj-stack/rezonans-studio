import React, { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Download, Power, Sliders, Upload } from 'lucide-react';
import { triggerBlobDownload } from '../audio/exporters';
import { VstPlugin } from '../types/synth';

interface VstPluginRackProps {
  rack: VstPlugin[];
  onChangeRack: (next: VstPlugin[]) => void;
  onLoadImpulseFile: (file: File) => Promise<boolean>;
}

export const VstPluginRack: React.FC<VstPluginRackProps> = ({
  rack,
  onChangeRack,
  onLoadImpulseFile,
}) => {
  const presetInputRef = useRef<HTMLInputElement | null>(null);
  const irInputRef = useRef<HTMLInputElement | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const togglePlugin = (id: string) => {
    onChangeRack(rack.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p)));
  };

  const updateParam = (pluginId: string, key: string, value: number) => {
    onChangeRack(
      rack.map((p) =>
        p.id === pluginId
          ? {
              ...p,
              params: p.params.map((pr) => (pr.key === key ? { ...pr, value } : pr)),
            }
          : p
      )
    );
  };

  const movePlugin = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= rack.length) return;
    const copy = [...rack];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    onChangeRack(copy);
  };

  const handleExportRack = () => {
    const payload = JSON.stringify(
      {
        format: 'rezonans-vst-chain',
        exportedAt: new Date().toISOString(),
        plugins: rack,
      },
      null,
      2
    );
    const blob = new Blob([payload], { type: 'application/json' });
    triggerBlobDownload(blob, 'rezonans-rack.vstpreset.json');
    setNotice('Wyeksportowano łańcuch wtyczek (.vstpreset.json)');
    window.setTimeout(() => setNotice(null), 3200);
  };

  const handleImportRackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const importedPlugins: VstPlugin[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.plugins)
        ? parsed.plugins
        : [];
      if (importedPlugins.length > 0 && importedPlugins[0].id && Array.isArray(importedPlugins[0].params)) {
        onChangeRack(importedPlugins);
        setNotice(`Załadowano preset VST: ${file.name}`);
      } else {
        setNotice('Nieprawidłowa struktura pliku wtyczek VST.');
      }
    } catch {
      setNotice('Nie udało się odczytać pliku presetu VST.');
    } finally {
      e.target.value = '';
      window.setTimeout(() => setNotice(null), 3500);
    }
  };

  const handleImportIr = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ok = await onLoadImpulseFile(file);
    if (ok) {
      onChangeRack(
        rack.map((p) =>
          p.id === 'vst-reverb' ? { ...p, enabled: true, customIrName: file.name } : p
        )
      );
      setNotice(`Wczytano impuls IR (${file.name}) do Pogłosu Komorowego.`);
    } else {
      setNotice('Błąd dekodowania pliku odpowiedzi impulsowej WAV.');
    }
    e.target.value = '';
    window.setTimeout(() => setNotice(null), 3500);
  };

  const activeCount = rack.filter((p) => p.enabled).length;

  return (
    <div className="bg-[#11141c] border border-[#1f2532] rounded-lg p-4 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100 font-[var(--font-display)]">
            Rack Wtyczek VST3 / AU / CLAP
          </h3>
          <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400">
            <span>Aktywne moduły: {activeCount}/{rack.length}</span>
            <span aria-hidden="true">·</span>
            <span>Tor DSP 32-bit float</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={irInputRef}
            type="file"
            accept=".wav,audio/wav"
            onChange={handleImportIr}
            className="hidden"
          />
          <input
            ref={presetInputRef}
            type="file"
            accept=".json,.vstpreset"
            onChange={handleImportRackFile}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => irInputRef.current?.click()}
            className="hw-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded bg-[#161b26] hover:bg-[#1e2535] text-cyan-300 border border-[#263044] whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Wczytaj IR (.wav)
          </button>

          <button
            type="button"
            onClick={() => presetInputRef.current?.click()}
            className="hw-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded bg-[#161b26] hover:bg-[#1e2535] text-slate-200 border border-[#263044] whitespace-nowrap shrink-0"
          >
            <Sliders className="w-3.5 h-3.5" />
            Importuj .vstpreset
          </button>

          <button
            type="button"
            onClick={handleExportRack}
            className="hw-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded bg-[#161b26] hover:bg-[#1e2535] text-slate-200 border border-[#263044] whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Zapisz Rack
          </button>
        </div>
      </div>

      {notice && (
        <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded px-3 py-2">
          {notice}
        </div>
      )}

      {/* Modular Rack Units */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {rack.map((plugin, idx) => (
          <div
            key={plugin.id}
            className={`rounded-md border p-3.5 flex flex-col gap-3 transition-colors ${
              plugin.enabled
                ? 'bg-[#0c0f16] border-[#293244]'
                : 'bg-[#0a0c11] border-[#191e2a] opacity-70'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => togglePlugin(plugin.id)}
                    aria-label={plugin.enabled ? `Wyłącz ${plugin.name}` : `Włącz ${plugin.name}`}
                    className={`hw-btn w-7 h-7 rounded flex items-center justify-center border shrink-0 ${
                      plugin.enabled
                        ? 'bg-amber-500/20 text-amber-400 border-amber-500/45'
                        : 'bg-[#141822] text-slate-500 border-[#232938] hover:text-slate-300'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                  </button>
                  <div className="min-w-0">
                    <h4 className="text-xs font-semibold text-slate-100 truncate">{plugin.name}</h4>
                    <div className="text-[10px] font-mono text-slate-400 truncate">
                      {plugin.format} · {plugin.vendor} · {plugin.category}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => movePlugin(idx, -1)}
                  aria-label="Przesuń w górę łańcucha"
                  className="hw-btn p-1 rounded text-slate-400 hover:text-slate-100 disabled:opacity-30"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === rack.length - 1}
                  onClick={() => movePlugin(idx, 1)}
                  aria-label="Przesuń w dół łańcucha"
                  className="hw-btn p-1 rounded text-slate-400 hover:text-slate-100 disabled:opacity-30"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {plugin.customIrName && (
              <div className="text-[10px] font-mono text-cyan-300 truncate">
                Aktywny IR: {plugin.customIrName}
              </div>
            )}

            {/* Plugin DSP Parameters */}
            <div className="space-y-2.5 pt-1 border-t border-[#1a202d]">
              {plugin.params.map((param) => {
                const displayValue =
                  param.unit === '%' && param.max <= 1
                    ? Math.round(param.value * 100)
                    : Number(param.value.toFixed(param.step < 1 ? 2 : 0));

                return (
                  <div key={param.key} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">{param.label}</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {displayValue}
                        <span className="text-slate-500 ml-0.5">{param.unit}</span>
                      </span>
                    </div>
                    <input
                      type="range"
                      min={param.min}
                      max={param.max}
                      step={param.step}
                      value={param.value}
                      onChange={(e) => updateParam(plugin.id, param.key, parseFloat(e.target.value))}
                      className="studio-slider w-full"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
