import { useEffect } from 'react';
import { useBitcode } from '../core/context';
import { modelName, providerName, usedModel } from '../core/models.ts';
import type { ChatOptions, ModelList } from '../core/types';
import { useText } from '../i18n';
import { CardRow } from './CardRow';
import { Icon } from './Icon';
import { useTheme } from './theme';

/** Reads them when the screen opens, so that names are ready before the user looks for a model. */
export function useModels(): ModelList | null {
  const { state, actions } = useBitcode();
  const isConnected = state.link.phase === 'connected';
  useEffect(() => {
    if (isConnected) void actions.loadModels();
  }, [isConnected, actions]);
  return state.models;
}

type ModelRowProps = { options: ChatOptions; onPress: () => void; disabled?: boolean; isTitled?: boolean };

/** The model in use. Without a title above, the second line says that it is a model. */
export function ModelRow({ options, onPress, disabled = false, isTitled = false }: ModelRowProps) {
  const t = useText();
  const theme = useTheme();
  const used = usedModel(useModels(), options);
  const origin = options.model === null ? t('model_asComputer') : providerName(options.model);
  const place = used?.place === 'cloud' ? t('model_inCloud') : used?.place === 'computer' && options.model !== null ? t('model_onComputer') : null;
  return (
    <CardRow
      icon="model"
      label={used ? modelName(used.id) : t('model_asComputer')}
      detail={isTitled ? [used ? origin : null, place].filter(Boolean).join(', ') || undefined : [t('model'), used?.place === 'cloud' ? place : null].filter(Boolean).join(', ')}
      disabled={disabled}
      trailing={<Icon name="chevronRight" size={20} color={theme.secondary} />}
      onPress={onPress}
    />
  );
}
