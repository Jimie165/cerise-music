import { useState } from 'react';
import { coveredPageExit, getDetailMotion, pageMotion } from '@/utils/viewTransition';
import { AnimatePresence, motion as m } from 'framer-motion';
import ArtworkThemeLayer from '@/components/layout/ArtworkThemeLayer';
import ScrollArea from '@/components/common/ScrollArea';
import PlaylistDetail from '@/features/playlists/detail/PlaylistDetail';
import PlaylistList from '@/features/playlists/PlaylistList';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useThemeStore } from '@/store/useThemeStore';

export default function PlaylistsRoot({ isPageVisible }: { isPageVisible: boolean }) {
  const activePlaylistDetail = useNavigationStore((state) => state.activePlaylistDetail);
  const entered = useNavigationStore((state) => state.playlistDetailEntered);

  const sidebarDetail = !!activePlaylistDetail && !activePlaylistDetail.transitionSource;
  // Whether the list was last covered by a sidebar-opened detail, which swaps like a page change.
  const [pageSwap, setPageSwap] = useState(sidebarDetail);
  if (activePlaylistDetail && sidebarDetail !== pageSwap) setPageSwap(sidebarDetail);

  // Suppress the covered list's paint while retaining measurable return targets.
  const covered = !!activePlaylistDetail && (entered || sidebarDetail);
  return (
    <m.div
      className="min-h-full"
      initial={false}
      // A sidebar-opened detail swaps with the list like any page change: the list fades out
      // first and only fades back in after the detail has left. Cover transitions stay instant.
      animate={covered ? { opacity: 0, y: pageSwap ? pageMotion.exit.y : 0 } : { opacity: 1, y: 0 }}
      transition={
        pageSwap
          ? { ...pageMotion.transition, delay: covered ? 0 : pageMotion.transition.duration }
          : { duration: 0 }
      }
      inert={!!activePlaylistDetail}
      aria-hidden={!!activePlaylistDetail}
    >
      <PlaylistList isVisible={isPageVisible && !activePlaylistDetail} />
    </m.div>
  );
}

/** Keep the source cards and their scroll position intact throughout the return transition. */
export function PlaylistDetailOverlay({
  isVisible,
  pageEntered,
}: {
  isVisible: boolean;
  /** Whether the page that was shown before has finished leaving. */
  pageEntered: boolean;
}) {
  const currentPage = useNavigationStore((state) => state.currentPage);
  const hasOverlay = useNavigationStore((state) => state.hasOverlay);
  const activeDetail = useNavigationStore((state) => state.activePlaylistDetail);
  const behindRestoring = useNavigationStore((state) => state.hasOverlay && state.overlayRestoring);
  // Mounting the song list during the previous page's exit would stall that animation, and under
  // a restored detail it would hold up a page that hides it anyway.
  const ready = pageEntered && !behindRestoring;
  const detail = ready ? activeDetail : null;
  const entered = useNavigationStore((state) => state.playlistDetailEntered);
  const coverTransition = useNavigationStore((state) => state.coverTransition);
  const moreTransitionsEnabled = useThemeStore((state) => state.moreTransitionsEnabled);
  // Without a source cover the detail was opened from the sidebar: use the shared page motion.
  const motion = detail?.transitionSource
    ? getDetailMotion(detail.transitionSource, undefined, moreTransitionsEnabled)
    : pageMotion;
  // Like page changes, a sidebar-opened detail enters only after what it replaces has faded out:
  // another detail (AnimatePresence waits), the previous page, or the playlist list (delayed).
  const pageSwap = !!detail && !detail.transitionSource;
  const shown = ready ? detail : 'previous-page';
  const [previousShown, setPreviousShown] = useState(shown);
  const [enterDelay, setEnterDelay] = useState(0);
  if (shown !== previousShown) {
    setPreviousShown(shown);
    setEnterDelay(pageSwap && !previousShown ? pageMotion.transition.duration : 0);
  }

  return (
    <AnimatePresence
      initial={false}
      mode={pageSwap ? 'wait' : 'sync'}
      custom={{ page: currentPage, replaced: !!activeDetail, coverTransition }}
    >
      {detail && (
        <ArtworkThemeLayer
          key={`${detail.id}-${detail.scrollKey}`}
          data-transition-layer={detail.transitionSource?.coverId}
          {...motion}
          animate={{
            ...motion.animate,
            ...(pageSwap && { transition: { ...pageMotion.transition, delay: enterDelay } }),
            // The content surface owns the resting corner clip. Keeping a second
            // clip-path here leaves WebView compositing the transparent source page.
            transitionEnd: { clipPath: 'none' },
          }}
          variants={{
            exit: (context: {
              page: string;
              replaced: boolean;
              coverTransition: typeof coverTransition;
            }) =>
              hasOverlay
                ? coveredPageExit
                : context.page !== currentPage || context.replaced
                  ? {
                      ...pageMotion.exit,
                      x: '0%',
                      clipPath: 'inset(0% 0% 0% 0% round 0px)',
                      transition: pageMotion.transition,
                    }
                  : detail.transitionSource
                    ? getDetailMotion(
                        detail.transitionSource,
                        context.coverTransition,
                        moreTransitionsEnabled,
                      ).exit
                    : pageMotion.exit,
          }}
          exit="exit"
          onAnimationComplete={(definition) => {
            if (definition !== 'exit') {
              useNavigationStore.getState().completePlaylistDetailEnter(detail);
            }
          }}
          className="absolute inset-0 z-50 overflow-hidden bg-surface dark:bg-surface-container-low base-theme:bg-background"
        >
          <div
            data-tauri-drag-region
            className="absolute top-0 left-0 right-36 h-6 z-100 bg-transparent"
          />
          <ScrollArea
            className="h-full"
            topOffset={48}
            navigationScrollKey={detail.scrollKey}
            navigationActive={isVisible && !hasOverlay}
          >
            <div className="min-h-full">
              <PlaylistDetail
                id={detail.id}
                name={detail.name}
                transitionSource={detail.transitionSource}
                isVisible={isVisible && !hasOverlay}
                entered={entered}
              />
            </div>
          </ScrollArea>
        </ArtworkThemeLayer>
      )}
    </AnimatePresence>
  );
}
