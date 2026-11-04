import { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { IoClose } from 'react-icons/io5';
import clsx from 'clsx';
import { libraryService, type ScopedIgnoredDirNames } from '@/services/libraryService';
import CustomTooltip from '@/components/common/CustomTooltip';
import { SettingsGroup } from '@/features/settings/components/SettingsControls';

const EMPTY_IGNORED_DIRS: ScopedIgnoredDirNames = {
  common: [],
  music: [],
};

const SCOPE_CONFIG = {
  common: {
    emptyText: '尚未配置忽略目录',
    placeholder: '输入忽略的目录名',
  },
};

export default function IgnoredDirsSection() {
  const [ignoredDirs, setIgnoredDirs] = useState<ScopedIgnoredDirNames>(EMPTY_IGNORED_DIRS);
  const [input, setInput] = useState('');
  const [savingIgnored, setSavingIgnored] = useState(false);

  useEffect(() => {
    let cancelled = false;

    libraryService
      .getScopedIgnoredDirNames()
      .then((list) => {
        if (!cancelled) {
          const names = new Map<string, string>();
          for (const name of [...list.common, ...list.music]) names.set(name.toLowerCase(), name);
          setIgnoredDirs({ common: [...names.values()], music: [] });
        }
      })
      .catch((e) => {
        console.error('Failed to load ignored dirs', e);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const persistIgnoredDirs = async (next: ScopedIgnoredDirNames) => {
    if (savingIgnored) return;
    setSavingIgnored(true);
    try {
      const saved = await libraryService.setScopedIgnoredDirNames(next);
      setIgnoredDirs(saved);
    } catch (e) {
      console.error(e);
      toast.error('保存忽略列表失败', { id: 'ignored-dirs' });
    } finally {
      setSavingIgnored(false);
    }
  };

  const addIgnoredDir = () => {
    if (savingIgnored) return;
    const name = input.trim();
    if (!name) return;

    if (ignoredDirs.common.some((d) => d.toLowerCase() === name.toLowerCase())) {
      setInput('');
      return;
    }

    const next: ScopedIgnoredDirNames = {
      ...ignoredDirs,
      common: [...ignoredDirs.common, name],
    };

    setInput('');
    void persistIgnoredDirs(next).catch(console.error);
  };

  const removeIgnoredDir = (name: string) => {
    const next: ScopedIgnoredDirNames = {
      ...ignoredDirs,
      common: ignoredDirs.common.filter((d) => d !== name),
    };
    void persistIgnoredDirs(next).catch(console.error);
  };

  const renderDirs = () => {
    const config = SCOPE_CONFIG.common;
    const dirs = ignoredDirs.common;

    return (
      <div className="space-y-2.5 px-3.5 py-3">
        <div className="flex flex-wrap gap-1.5">
          {dirs.length === 0 && (
            <span className="text-xs text-on-surface-variant/70">{config.emptyText}</span>
          )}
          {dirs.map((name) => (
            <div
              key={name}
              className="settings-subtle inline-flex items-center gap-1 rounded-md py-0.5 pl-2 pr-1 text-[13px] text-on-surface"
            >
              {name}
              <CustomTooltip text="移除">
                <button
                  disabled={savingIgnored}
                  onClick={() => removeIgnoredDir(name)}
                  aria-label={`移除 ${name}`}
                  className="flex h-4 w-4 items-center justify-center rounded-full text-on-surface-variant hover:bg-on-surface/10 hover:text-on-surface active:scale-90"
                >
                  <IoClose className="text-xs" />
                </button>
              </CustomTooltip>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addIgnoredDir();
              }
            }}
            placeholder={config.placeholder}
            className="settings-control flex-1 rounded-md px-2.5 py-1 text-[13px] text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:ring-2 focus:ring-primary/50"
          />
          <button
            onClick={() => addIgnoredDir()}
            disabled={!input.trim() || savingIgnored}
            className={clsx(
              'rounded-md px-3 py-1 text-[13px] font-medium transition-transform active:scale-[0.97]',
              !input.trim() || savingIgnored
                ? 'settings-control cursor-not-allowed text-on-surface-variant'
                : 'bg-primary base-theme:dark:bg-primary-container base-theme:dark:text-on-primary-container text-on-primary hover:brightness-110',
            )}
          >
            添加
          </button>
        </div>
      </div>
    );
  };

  return (
    <SettingsGroup
      title="忽略目录"
      footer="扫描时会跳过名称匹配以下任一项的目录（不区分大小写）。常用于排除项目目录里的非音乐内容。"
    >
      {renderDirs()}
    </SettingsGroup>
  );
}
