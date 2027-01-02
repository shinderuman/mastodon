/* eslint-disable react/jsx-no-bind -- Seek buttons pass their individual offsets. */
import { useCallback, useEffect, useRef, useState } from 'react';

import { FormattedMessage } from 'react-intl';

import type { Video } from '../util/deck_video_library';

const nicoOrigin = 'https://embed.nicovideo.jp';
const youtubeOrigin = 'https://www.youtube.com';

interface PlayerMessage {
  eventName?: string;
  playerId?: string;
  sourceConnectorType?: number;
  event?: string;
  data?: {
    videoInfo?: { title?: string };
    currentTime?: number;
    duration?: number;
    playerStatus?: number;
  };
  info?:
    | number
    | {
        currentTime?: number;
        duration?: number;
        playerState?: number;
        videoData?: { title?: string };
      };
}

function formatTime(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

interface Props {
  video: Video;
  serial: number;
  autoplay: boolean;
  onTitle: (title: string) => void;
  onEnd: () => void;
  actions: React.ReactNode;
}

export const DeckVideoEmbed: React.FC<Props> = ({
  video,
  serial,
  autoplay,
  onTitle,
  onEnd,
  actions,
}) => {
  const iframe = useRef<HTMLIFrameElement>(null);
  const handlers = useRef({ onTitle, onEnd });
  useEffect(() => {
    handlers.current = { onTitle, onEnd };
  }, [onTitle, onEnd]);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'ended' | 'error'>(
    'loading',
  );
  const clock = useRef({ time: 0, duration: 0, updated: 0, playing: false });
  const playerId = `deck-video-${serial}`;
  const nico = video.provider === 'nico';
  const origin = nico ? nicoOrigin : youtubeOrigin;
  const src = nico
    ? `${origin}/watch/${video.id}?jsapi=1&playerId=${playerId}`
    : `${origin}/embed/${video.id}?enablejsapi=1&playsinline=1&origin=${encodeURIComponent(window.location.origin)}`;

  const send = (command: string, args: unknown[] = []) => {
    const message = nico
      ? {
          eventName: command,
          data: command === 'seek' ? { time: args[0] } : undefined,
          playerId,
          sourceConnectorType: 1,
        }
      : JSON.stringify({
          event: 'command',
          func: command,
          args,
          id: playerId,
          channel: 'widget',
        });
    iframe.current?.contentWindow?.postMessage(message, origin);
  };
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });

  useEffect(() => {
    let ready = false;
    let started = false;
    let ended = false;
    let handshake: number | undefined;
    const frame = iframe.current;
    const listening = () => {
      frame?.contentWindow?.postMessage(
        JSON.stringify({ event: 'listening', id: playerId, channel: 'widget' }),
        origin,
      );
      for (const event of ['onReady', 'onStateChange', 'onError'])
        sendRef.current('addEventListener', [event]);
    };
    const loaded = () => {
      if (nico || ready) return;
      listening();
      window.clearInterval(handshake);
      handshake = window.setInterval(listening, 350);
    };
    const markReady = () => {
      if (ready) return;
      ready = true;
      window.clearInterval(handshake);
      setStatus('ready');
      if (autoplay) sendRef.current(nico ? 'play' : 'playVideo');
    };
    const metadata = (currentTime?: number, length?: number) => {
      if (typeof length === 'number' && Number.isFinite(length) && length > 0) {
        clock.current.duration = length;
        setDuration(length);
      }
      if (
        typeof currentTime === 'number' &&
        Number.isFinite(currentTime) &&
        currentTime >= 0
      ) {
        clock.current.time = currentTime;
        clock.current.updated = performance.now();
        setTime(currentTime);
      }
    };
    const stateChange = (playing: boolean, finished: boolean) => {
      clock.current.playing = playing;
      if (playing) {
        started = true;
        ended = false;
        setStatus('ready');
      }
      if (finished && started && !ended) {
        ended = true;
        setStatus('ended');
        handlers.current.onEnd();
      }
    };
    const message = (event: MessageEvent<unknown>) => {
      if (event.origin !== origin || event.source !== frame?.contentWindow)
        return;
      let payload: unknown;
      try {
        payload =
          typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (!payload || typeof payload !== 'object') return;
      const data = payload as PlayerMessage;
      if (nico) {
        if (data.sourceConnectorType !== 0 || data.playerId !== playerId)
          return;
        if (data.eventName === 'loadComplete') {
          const title = data.data?.videoInfo?.title;
          if (typeof title === 'string') handlers.current.onTitle(title);
          markReady();
        } else if (data.eventName === 'playerMetadataChange') {
          metadata(
            typeof data.data?.currentTime === 'number'
              ? data.data.currentTime / 1000
              : undefined,
            typeof data.data?.duration === 'number'
              ? data.data.duration / 1000
              : undefined,
          );
        } else if (
          data.eventName === 'playerStatusChange' ||
          data.eventName === 'statusChange'
        ) {
          stateChange(
            data.data?.playerStatus === 2,
            data.data?.playerStatus === 4,
          );
        } else if (
          data.eventName === 'error' ||
          data.eventName === 'player-error:video:play'
        )
          setStatus('error');
      } else {
        if (data.event === 'onReady' || data.event === 'initialDelivery')
          markReady();
        if (data.event === 'onError') setStatus('error');
        if (
          (data.event === 'infoDelivery' || data.event === 'initialDelivery') &&
          typeof data.info === 'object'
        ) {
          const title = data.info.videoData?.title;
          if (typeof title === 'string') handlers.current.onTitle(title);
          metadata(data.info.currentTime, data.info.duration);
          if (typeof data.info.playerState === 'number')
            stateChange(
              data.info.playerState === 1,
              data.info.playerState === 0,
            );
        }
        if (data.event === 'onStateChange' && typeof data.info === 'number')
          stateChange(data.info === 1, data.info === 0);
      }
    };
    window.addEventListener('message', message);
    frame?.addEventListener('load', loaded);
    if (!nico) loaded();
    const timer = window.setTimeout(() => {
      if (!ready) setStatus('error');
    }, 25000);
    return () => {
      window.removeEventListener('message', message);
      frame?.removeEventListener('load', loaded);
      window.clearInterval(handshake);
      window.clearTimeout(timer);
    };
  }, [autoplay, nico, origin, playerId]);

  const seek = useCallback(
    (delta: number) => {
      const current = clock.current;
      const elapsed = current.playing
        ? (performance.now() - current.updated) / 1000
        : 0;
      const target = Math.max(
        0,
        Math.min(current.duration, current.time + elapsed + delta),
      );
      sendRef.current(
        nico ? 'seek' : 'seekTo',
        nico ? [Math.round(target * 1000)] : [target, true],
      );
      current.time = target;
      current.updated = performance.now();
      setTime(target);
    },
    [nico],
  );

  return (
    <>
      <iframe
        ref={iframe}
        src={src}
        title={nico ? 'ニコニコ動画' : 'YouTube'}
        allow='autoplay; fullscreen; picture-in-picture; encrypted-media'
        allowFullScreen
        referrerPolicy='strict-origin-when-cross-origin'
        className='deck-video-player__frame'
      />
      <div className='deck-video-player__toolbar'>
        {[-60, -10, 10, 60].map((delta) => (
          <button
            key={delta}
            type='button'
            disabled={!duration || status === 'error'}
            onClick={() => {
              seek(delta);
            }}
          >
            {delta > 0 ? '+' : '−'}
            {Math.abs(delta)}
            <FormattedMessage id='deck.video.seconds' defaultMessage='s' />
          </button>
        ))}
        <span className='deck-video-player__time'>
          {status === 'loading' ? (
            <FormattedMessage
              id='deck.video.loading'
              defaultMessage='Loading…'
            />
          ) : status === 'error' ? (
            <FormattedMessage
              id='deck.video.playback_error'
              defaultMessage='Playback error'
            />
          ) : (
            `${formatTime(time)} / ${formatTime(duration)}`
          )}
        </span>
        {actions}
      </div>
    </>
  );
};
