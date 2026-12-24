import i18n from '@/i18n/index';
import toast from 'react-hot-toast';
import { usePlayerStore } from '@/store/usePlayerStore';

export interface AudioOutputError {
  session_id: number;
  message: string;
  unavailable: boolean;
}

export function handleAudioOutputError(error: AudioOutputError) {
  const state = usePlayerStore.getState();
  if (state.mediaKind !== 'audio') return;
  if (error.unavailable) {
    usePlayerStore.setState({ isPlaying: false, isAudioLoaded: false });
  }
  console.error('Audio output recovery failed', error.message);
  toast.error(i18n.t('player.outputError'));
}
