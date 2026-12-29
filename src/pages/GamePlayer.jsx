// Arcade Hub — game player page: stage + sidebar, leaderboard submission, overlays
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { getGame, LEADERBOARD_GAMES } from '../data/games.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useArc } from '../context/ArcContext.jsx'
import ReviveAd from '../components/ReviveAd.jsx'
import CONFIG from '../config.js'
import { useUI } from '../context/UIContext.jsx'
import SEO from '../components/SEO.jsx'
import AdUnit from '../components/AdUnit.jsx'
import Avatar from '../components/Avatar.jsx'
import MinecraftFriendsPanel from '../components/MinecraftFriendsPanel.jsx'
import { auth, isFirebaseConfigured } from '../firebase.js'
import { submitScore, getLeaderboard, getMyGameStat } from '../services/db.js'
import { pacmanLeaderboardId, pacmanLeaderboardLabel } from '../data/pacmanLeaderboard.js'
import { respondToEaglerTokenRequest } from '../utils/eagler-token-bridge.js'
import { inspectEaglerReadiness } from '../utils/eagler-readiness.js'
import { enterLandscapeMode, exitLandscapeMode, isMobileDevice } from '../utils/immersive.js'
import { sfx } from '../services/sfx.js'
import ConfettiBurst from '../components/ConfettiBurst.jsx'
import { recordDailyChallengeProgress } from '../services/daily-challenge.js'

import FlappyBird from '../games/FlappyBird.jsx'
import SnakeGame from '../games/SnakeGame.jsx'
import DinoGame from '../games/DinoGame.jsx'
import PacMan from '../games/PacMan.jsx'
import RPSSingle from '../games/RPSSingle.jsx'
import TicTacToeOnline from '../games/TicTacToeOnline.jsx'
import RPSOnline from '../games/RPSOnline.jsx'

import {
  Trophy, Volume2, VolumeX, RotateCcw, LogIn, ChevronRight, ListOrdered,
  Maximize2, Gamepad2, ShieldCheck, ExternalLink, Sparkles, AlertTriangle, RefreshCw,
} from 'lucide-react'

const CANVAS_GAMES = { flappy: FlappyBird, snake: SnakeGame, dino: DinoGame, pacman: PacMan }
const INLINE_GAMES = { rps: RPSSingle, tictactoe: TicTacToeOnline, rpsonline: RPSOnline }

export default function GamePlayer() {
  const { gameId } = useParams()
  const game = getGame(gameId)
  const { profile } = useAuth()
  const { toast } = useUI()
  const navigate = useNavigate()

  const [phase, setPhase] = useState('idle') // idle | playing | over
  const [score, setScore] = useState(0)
  const [best, setBest] = useState(null)           // personal best
  const [topFive, setTopFive] = useState([])
  const [gameOverInfo, setGameOverInfo] = useState(null) // {score, isNewBest, best}
  const [submitting, setSubmitting] = useState(false)
  const [sfxMuted, setSfxMuted] = useState(sfx.muted)
  const [resetKey, setResetKey] = useState(0)
  const [startNonce, setStartNonce] = useState(0)
  const [pacmanBoard, setPacmanBoard] = useState(pacmanLeaderboardId('campaign', 'normal'))
  const [pacmanRun, setPacmanRun] = useState(null)
  const resetRef = useRef(null)
  const pendingScoreRef = useRef(null)
  const gameOverAttemptRef = useRef(0)
  const stagePanelRef = useRef(null)
  const registerReset = useCallback((fn) => { resetRef.current = fn }, [])
  const [reviveNonce, setReviveNonce] = useState(0)
  const [reviveIndex, setReviveIndex] = useState(0)
  const [reviveDismissed, setReviveDismissed] = useState(false)
  const [orientationMessage, setOrientationMessage] = useState('')
  const orientationSessionRef = useRef(null)
  const isPacMan = gameId === 'pacman'
  const [focus, setFocus] = useState(false)
  const isCanvas = !!CANVAS_GAMES[gameId]
  const isLeaderboard = LEADERBOARD_GAMES.some((g) => g.id === gameId)
  const scoreBoardId = isPacMan ? pacmanBoard : gameId

  const loadSideData = useCallback(async () => {
    if (!isLeaderboard) return
    try {
      const [mine, top] = await Promise.all([
        getMyGameStat(scoreBoardId),
        getLeaderboard(scoreBoardId, 5, { includeCurrentRoles: true }),
      ])
      setBest(mine?.best ?? null)
      setTopFive(top)
    } catch { /* non-fatal */ }
  }, [scoreBoardId, isLeaderboard])

  useEffect(() => {
    gameOverAttemptRef.current += 1
    pendingScoreRef.current = null
    setSubmitting(false)
    setPhase('idle'); setScore(0); setGameOverInfo(null); setBest(null); setTopFive([])
    setStartNonce(0); setReviveNonce(0); setReviveIndex(0); setReviveDismissed(false); setPacmanRun(null)
    setPacmanBoard(pacmanLeaderboardId('campaign', 'normal'))
  }, [gameId])

  useEffect(() => { loadSideData() }, [loadSideData])

  const saveRankedRun = useCallback(async (run) => {
    if (!profile) {
      setGameOverInfo({ score: run.score, needsAuth: true, result: run.outcome, categoryLabel: run.categoryLabel, categoryMode: run.metadata.mode, categoryDifficulty: run.metadata.difficulty })
      return
    }
    setSubmitting(true)
    setGameOverInfo({ score: run.score, submitting: true, result: run.outcome, categoryLabel: run.categoryLabel, categoryMode: run.metadata.mode, categoryDifficulty: run.metadata.difficulty })
    try {
      const result = await submitScore(run.boardId, run.score, run.metadata)
      if (gameOverAttemptRef.current !== run.attempt) return
      const previousBest = Number(best) || 0
      const delta = result.isNewBest ? Math.max(0, run.score - previousBest) : 0
      setGameOverInfo({
        score: run.score,
        isNewBest: result.isNewBest,
        delta,
        saved: result.saved,
        best: result.best,
        result: run.outcome,
        categoryLabel: run.categoryLabel,
        categoryMode: run.metadata.mode,
        categoryDifficulty: run.metadata.difficulty,
      })
      if (result.isNewBest) sfx.personalBest()
      // submitScore returns the transactional cloud best in Firebase mode;
      // loadSideData independently refreshes the signed-in player's cloud row.
      setBest(result.best ?? null)
      if (result.saved) toast(`New personal best: ${run.score}!`, 'success')
      else if (run.score <= 0) toast('Score 0 was not added — ranked scores must be above zero.', 'info')
      else toast(`Score ${run.score} was not added; your personal best remains ${result.best}.`, 'info')
      void loadSideData()
    } catch (e) {
      if (gameOverAttemptRef.current !== run.attempt) return
      setGameOverInfo({
        score: run.score,
        submitError: e?.userMessage || 'Could not save your score.',
        result: run.outcome,
        categoryLabel: run.categoryLabel,
        categoryMode: run.metadata.mode,
        categoryDifficulty: run.metadata.difficulty,
      })
      toast(e?.userMessage || 'Could not save your score.', 'error')
    } finally {
      if (gameOverAttemptRef.current === run.attempt) setSubmitting(false)
    }
  }, [profile, toast, loadSideData])

  // Fired by canvas games after the run has conclusively ended.
  const handleGameOver = useCallback((finalScore, meta = {}) => {
    const value = Math.floor(finalScore || 0)
    const outcome = meta.result === 'victory' ? 'victory' : 'gameover'
    if (!isPacMan) recordDailyChallengeProgress(gameId, value)
    const attempt = ++gameOverAttemptRef.current
    setSubmitting(false)
    setReviveDismissed(false)
    pendingScoreRef.current = null
    if (!isLeaderboard) return

    const revived = meta.revived === true || reviveIndex > 0
    const categoryId = isPacMan ? pacmanLeaderboardId(meta.mode, meta.difficulty) : gameId
    const categoryLabel = isPacMan && categoryId
      ? `${meta.mode === 'campaign' ? 'Campaign' : 'Endless'} · ${String(meta.difficulty).replace(/^./, (c) => c.toUpperCase())}`
      : null
    const ranked = meta.ranked !== false && !revived && (!isPacMan || !!categoryId)
    if (!ranked) {
      let reason = 'This run did not use a ranked ruleset.'
      if (revived) reason = 'Revived runs are marked Assisted and do not count toward the ranked leaderboard.'
      else if (meta.difficulty === 'custom') reason = 'Custom difficulty runs are practice-only.'
      else if (Number(meta.startStage) > 1) reason = 'Ranked Endless runs must start at Stage 1.'
      else if (isPacMan && !categoryId) reason = 'Choose one of the four preset difficulties for a ranked run.'
      setGameOverInfo({ score: value, unranked: true, unrankedReason: reason, result: outcome })
      return
    }

    const boardId = categoryId
    const scoreMetadata = isPacMan ? {
      mode: meta.mode,
      difficulty: meta.difficulty,
      startStage: 1,
      revived: false,
      ranked: true,
      result: outcome,
      levelReached: Number(meta.levelReached || meta.startStage || 1),
    } : { result: outcome }
    const run = { score: value, outcome, metadata: scoreMetadata, boardId, categoryLabel, attempt }

    // Don't submit while the player can still buy a revive. A continued run is
    // assisted, so only decline/expire of the offer makes this score official.
    if (CONFIG.ads?.h5Ads && isCanvas && outcome === 'gameover') {
      pendingScoreRef.current = run
      setGameOverInfo({ score: value, pendingSubmission: true, result: outcome, categoryLabel })
      return
    }
    saveRankedRun(run)
  }, [gameId, isCanvas, isLeaderboard, isPacMan, profile, reviveIndex, saveRankedRun])

  const handlePacManRunStart = useCallback((run) => {
    setPacmanRun(run)
    if (!run.revived) { setReviveIndex(0); setReviveNonce(0) }
    const boardId = pacmanLeaderboardId(run.mode, run.difficulty)
    if (boardId) setPacmanBoard(boardId)
  }, [])

  const handlePacManStageClear = useCallback((run) => {
    if (run?.mode === 'campaign' && Number(run.level) === 1) {
      recordDailyChallengeProgress('pacman', 1)
    }
  }, [])

  const handleReviveDecline = useCallback(() => {
    setReviveDismissed(true)
    const pending = pendingScoreRef.current
    pendingScoreRef.current = null
    if (pending) saveRankedRun(pending)
  }, [saveRankedRun])

  const playAgain = useCallback(() => {
    gameOverAttemptRef.current += 1
    pendingScoreRef.current = null
    setSubmitting(false)
    setGameOverInfo(null)
    setScore(0)
    setPhase('idle')
    setStartNonce(0)
    setResetKey((k) => k + 1)
    setReviveNonce(0)
    setReviveIndex(0)
    setReviveDismissed(false)
    setPacmanRun(null)
  }, [])

  // Revive: each canvas game resumes its run with a short invulnerability window.
  const handleRevive = useCallback(() => {
    gameOverAttemptRef.current += 1
    pendingScoreRef.current = null
    setSubmitting(false)
    setGameOverInfo(null)
    setScore((s) => s) // score continuity — the canvas game keeps its own state
    setPhase('playing')
    setReviveNonce((n) => n + 1)
    setReviveIndex((i) => i + 1)
    setReviveDismissed(false)
    sfx.coin()
  }, [])

  const toggleSfx = useCallback(() => setSfxMuted(sfx.toggle()), [])
  const setEmbeddedSoundMuted = useCallback((muted) => {
    const value = !!muted
    if (sfx.muted !== value) sfx.toggle()
    setSfxMuted(value)
  }, [])
  const exitMinecraft = useCallback(() => {
    setFocus(false)
    navigate('/games')
  }, [navigate])

  const enterDinoFocus = useCallback(async () => {
    if (!isMobileDevice()) {
      orientationSessionRef.current = null
      setOrientationMessage('')
      // Desktop uses the app's CSS focus view (like Flappy Bird), not browser fullscreen.
      setFocus(true)
      return null
    }
    const session = await enterLandscapeMode(stagePanelRef.current, { lockOrientation: true })
    orientationSessionRef.current = session
    setOrientationMessage(session.orientationError || session.fullscreenError || '')
    setFocus(session.fullscreen)
    return session
  }, [])

  const leaveDinoFocus = useCallback(async () => {
    const session = orientationSessionRef.current
    orientationSessionRef.current = null
    await exitLandscapeMode(session)
    setOrientationMessage('')
    setFocus(false)
  }, [])

  const startCanvasGame = useCallback(() => {
    setReviveIndex(0)
    setReviveNonce(0)
    setReviveDismissed(false)
    if (gameId === 'dino') {
      void (async () => {
        await enterDinoFocus()
        setStartNonce((nonce) => nonce + 1)
        setPhase('playing')
      })()
      return
    }
    if (gameId === 'pacman') setStartNonce((nonce) => nonce + 1)
    setPhase('playing')
  }, [gameId, enterDinoFocus])

  useEffect(() => {
    if (phase !== 'idle' || gameId !== 'dino') return undefined
    const onStartKey = (e) => {
      if (e.code !== 'Space' && e.code !== 'Enter') return
      e.preventDefault()
      startCanvasGame()
    }
    window.addEventListener('keydown', onStartKey, { passive: false })
    return () => window.removeEventListener('keydown', onStartKey)
  }, [gameId, phase, startCanvasGame])

  // Dino requests fullscreen and landscape only on mobile; desktop play stays in-page.
  const exitFocus = useCallback(() => {
    if (gameId === 'dino') { void leaveDinoFocus(); return }
    setFocus(false)
  }, [gameId, leaveDinoFocus])
  const toggleFocus = useCallback(() => {
    if (gameId !== 'dino' || !isMobileDevice()) { setFocus((current) => !current); return }
    if (focus) void leaveDinoFocus()
    else void enterDinoFocus()
  }, [gameId, focus, enterDinoFocus, leaveDinoFocus])
  useEffect(() => {
    if (phase === 'playing') {
      if (gameId === 'dino') setFocus(isMobileDevice() ? !!orientationSessionRef.current?.fullscreen : true)
      else setFocus(true)
    } else if (gameId === 'pacman' && phase === 'idle') setFocus(false)
  }, [gameId, phase])

  useEffect(() => {
    if (gameId !== 'dino') return undefined
    const onFullscreenChange = () => {
      const session = orientationSessionRef.current
      const activeElement = document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement || null
      if (session && activeElement !== stagePanelRef.current) {
        orientationSessionRef.current = null
        void exitLandscapeMode(session)
        setOrientationMessage('')
        setFocus(false)
      }
    }
    const events = ['fullscreenchange', 'webkitfullscreenchange', 'MSFullscreenChange']
    events.forEach((eventName) => document.addEventListener(eventName, onFullscreenChange))
    return () => events.forEach((eventName) => document.removeEventListener(eventName, onFullscreenChange))
  }, [gameId])
  useEffect(() => () => {
    const session = orientationSessionRef.current
    orientationSessionRef.current = null
    void exitLandscapeMode(session)
  }, [])
  useEffect(() => {
    if (!focus) return undefined
    const onKey = (event) => { if (event.code === 'Escape') exitFocus() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focus, exitFocus])

  if (!game) {
    return (
      <div className="page container">
        <SEO title="Unknown game" path="games" />
        <h1 className="page-title">That cabinet doesn&apos;t exist</h1>
        <p className="page-sub">The game you&apos;re looking for was unplugged. Pick another one from the floor.</p>
        <Link to="/games" className="btn btn-primary" style={{ marginTop: 16 }}>Browse all games</Link>
      </div>
    )
  }

  const CanvasGame = CANVAS_GAMES[gameId]
  const InlineGame = INLINE_GAMES[gameId]
  const selectedBoardParts = pacmanBoard?.split('-') || []
  const selectedPacmanMode = gameOverInfo?.categoryMode || selectedBoardParts[1] || 'campaign'
  const selectedPacmanDifficulty = gameOverInfo?.categoryDifficulty || selectedBoardParts[2] || 'normal'
  const leaderboardHref = isPacMan
    ? `/leaderboard?game=pacman&mode=${selectedPacmanMode}&difficulty=${selectedPacmanDifficulty}`
    : `/leaderboard?game=${gameId}`

  return (
    <div className="page container">
      <SEO title={game.name} description={`Play ${game.name} free on Arcade Hub — ${game.tagline}`} path={`games/${game.id}`} />

      <div className={`game-page${focus ? ' game-focus' : ''}`}>
        {/* ── Stage ── */}
        <div className={`game-stage-panel${focus ? ' focus-active' : ''}${gameId === 'dino' ? ' dino-stage' : ''}${gameId === 'minecraft' ? ' minecraft-game-stage' : ''}`} ref={stagePanelRef}>
          {gameId !== 'minecraft' && <div className="game-stage-head">
            <div className="game-stage-title">
              <Gamepad2 size={19} />
              <strong>{game.name}</strong>
              <span className={`chip chip-${game.category === 'leaderboard' ? 'leaderboard' : game.category === 'multiplayer' ? 'multiplayer' : 'single'}`}>
                {game.category === 'leaderboard' ? 'Leaderboard' : game.category === 'multiplayer' ? 'Multiplayer' : 'Single player'}
              </span>
              {isPacMan && pacmanRun && (
                <span className={`pacman-run-badge header-run-badge${pacmanRun.ranked ? '' : ' practice'}`}>
                  {pacmanRun.mode} · {pacmanRun.difficulty}{pacmanRun.ranked ? '' : ' · Practice'}
                </span>
              )}
            </div>
            <div className="game-stage-hud">
              {isCanvas && phase !== 'idle' && <span className="hud-chip">SCORE {score}</span>}
              {isCanvas && best !== null && <span className="hud-chip best-chip"><Trophy size={13} /> {best}</span>}
              <button className="icon-btn small" onClick={toggleSfx} aria-label={sfxMuted ? 'Unmute sounds' : 'Mute sounds'}>
                {sfxMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
              </button>
              {focus ? (
                <button className="focus-toggle focus-on focus-exit-text" onClick={toggleFocus} aria-label="Exit focus mode" title="Exit focus (Esc)">EXIT</button>
              ) : (
                <button className="icon-btn small focus-toggle" onClick={toggleFocus} aria-label="Enter focus mode" title="Focus mode"><Maximize2 size={17} /></button>
              )}
            </div>
          </div>}
          {gameId === 'dino' && orientationMessage && <p className="landscape-mode-note" role="status">{orientationMessage}</p>}

          {/* Minecraft embed */}
          {gameId === 'minecraft' ? (
            <MinecraftEmbed fullscreenElementRef={stagePanelRef} onExit={exitMinecraft} onImmersiveChange={setFocus} profile={profile} />
          ) : InlineGame ? (
            <div className="inline-game-wrap"><InlineGame /></div>
          ) : (
            <div className="game-canvas-wrap">
              {/* Canvas game */}
              <CanvasGame
                key={`${gameId}-${resetKey}`}
                phase={phase}
                setPhase={setPhase}
                onScore={setScore}
                onGameOver={handleGameOver}
                registerReset={registerReset}
                reviveNonce={reviveNonce}
                startNonce={startNonce}
                sfxMuted={sfxMuted}
                onSoundChange={setEmbeddedSoundMuted}
                onRunStart={isPacMan ? handlePacManRunStart : undefined}
                onStageClear={isPacMan ? handlePacManStageClear : undefined}
              />

              {/* Overlays */}
              {phase === 'idle' && (
                <div className="game-overlay" onPointerDown={() => {
                  if (gameId === 'dino') startCanvasGame()
                  else if (gameId !== 'pacman') setPhase('playing')
                }}>
                  <span className="overlay-kicker">{game.name}</span>
                  <h2>READY?</h2>
                  <p>{gameId === 'flappy' && 'Tap, click or press SPACE to flap through the pipes.'}
                     {gameId === 'snake' && 'Steer with arrow keys or swipe. Eat apples, don’t eat yourself.'}
                     {gameId === 'dino' && 'SPACE / tap to start. Jump the cacti and duck beneath the birds.'}
                     {gameId === 'pacman' && 'Choose your mode, difficulty and theme. Ranked Endless runs start at Stage 1; custom, later-start and revived runs are practice-only.'}</p>
                  <button className="btn btn-primary btn-lg overlay-btn" onPointerDown={(e) => e.stopPropagation()} onClick={startCanvasGame}>START GAME</button>
                </div>
              )}
              {phase === 'over' && gameOverInfo && (
                <div className="game-overlay">
                  <span className="overlay-kicker">{gameOverInfo.result === 'victory' ? 'MAZE CLEARED' : 'GAME OVER'}</span>
                  <div className="final-score">{gameOverInfo.score}<small>points</small></div>
                  {gameOverInfo.isNewBest && (
                    <>
                      <ConfettiBurst active delta={gameOverInfo.delta || 0} />
                      <div className="new-best-banner">
                        <Sparkles size={17} /> NEW PERSONAL BEST!{gameOverInfo.delta > 0 ? ` (+${Number(gameOverInfo.delta).toLocaleString()})` : ''}
                      </div>
                    </>
                  )}
                  {gameOverInfo.categoryLabel && <div className="pacman-run-badge gameover-run-badge"><Trophy size={13} /> {gameOverInfo.categoryLabel}</div>}
                  {gameOverInfo.pendingSubmission && <p className="overlay-note">Your score is held until you decline the revive. Continuing makes this an Assisted practice run.</p>}
                  {gameOverInfo.needsAuth && <p className="overlay-note">Sign in to save this score to the global leaderboard.</p>}
                  {gameOverInfo.unranked && <p className="overlay-note">{gameOverInfo.unrankedReason || 'This score is practice-only and will not be added to the ranked leaderboard.'}</p>}
                  {gameOverInfo.saved === false && !gameOverInfo.submitting && !gameOverInfo.submitError && (
                    <p className="overlay-note">{gameOverInfo.score <= 0
                      ? 'This run did not create a leaderboard entry because ranked scores must be above zero.'
                      : `Not a new personal best. Your leaderboard record stays at ${gameOverInfo.best}.`}</p>
                  )}
                  {gameOverInfo.submitError && <p className="overlay-note">{gameOverInfo.submitError}</p>}
                  {isCanvas && gameOverInfo.result !== 'victory' && !reviveDismissed && CONFIG.ads?.h5Ads && (
                    <ReviveAd
                      gameName={game.name}
                      reviveIndex={reviveIndex}
                      isPacMan={isPacMan}
                      onRevive={handleRevive}
                      onDecline={handleReviveDecline}
                    />
                  )}
                  {(!isCanvas || gameOverInfo.result === 'victory' || reviveDismissed || !CONFIG.ads?.h5Ads) && (
                    <div className="overlay-actions">
                      <button className="btn btn-primary btn-lg" onClick={playAgain}><RotateCcw size={18} /> Play again</button>
                      {gameOverInfo.needsAuth
                        ? <Link className="btn btn-secondary btn-lg" to="/signup"><LogIn size={18} /> Sign up free</Link>
                        : <Link className="btn btn-ghost btn-lg" to={leaderboardHref}><ListOrdered size={18} /> Leaderboard</Link>}
                    </div>
                  )}
                  {submitting && <p className="overlay-note">Saving score…</p>}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Sidebar ── */}
        <aside className="game-sidebar">
          {/* How to play */}
          <div className="panel how-to-card">
            <h3 className="side-title"><Gamepad2 size={17} /> How to play</h3>
            <ul className="how-to">{game.instructions.map((step) => <li key={step}>{step}</li>)}</ul>
          </div>

          {/* Personal best + top 5 (leaderboard games) */}
          {isLeaderboard && (
            <div className="panel">
              <h3 className="side-title"><Trophy size={17} /> Your best</h3>
              {profile ? (
                <div className="my-best-row">
                  <div className="my-best-number">{best ?? 0}</div>
                  <div className="my-best-meta">points{best === null && ' — finish a run to set it!'}</div>
                </div>
              ) : (
                <div className="signin-cta">
                  <p>Create a free account to lock in your high score.</p>
                  <Link to="/signup" className="btn btn-primary btn-sm"><LogIn size={15} /> Sign up free</Link>
                </div>
              )}

              {isPacMan && (
                <div className="pacman-run-badge pacman-sidebar-badge">
                  <Trophy size={13} /> Ranked board · {pacmanLeaderboardLabel(selectedPacmanMode, selectedPacmanDifficulty)}
                </div>
              )}

              <div className="mini-lb">
                <div className="mini-lb-head">
                  <h4>Top 5 players</h4>
                  <Link to={leaderboardHref} className="section-link">All <ChevronRight size={14} /></Link>
                </div>
                {topFive.length === 0 && <p className="field-hint">No scores yet — the first legend gets remembered forever.</p>}
                {topFive.map((entry, i) => (
                  <div className="mini-lb-row" key={entry.uid}>
                    <span className="lb-rank">#{i + 1}</span>
                    <Avatar name={entry.username} color={entry.avatarColor} size={24} role={entry.role} />
                    <span className="mini-lb-name">@{entry.username}</span>
                    <span className="mini-lb-score">{entry.best}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Multiplayer / misc notes */}
          {game.category === 'multiplayer' && (
            <div className="panel">
              <h3 className="side-title"><ShieldCheck size={17} /> Fair play rules</h3>
              <ul className="how-to">
                <li>Rooms are private and close when both players leave.</li>
                <li>Invites expire the moment they&apos;re accepted or ignored.</li>
                <li>Keep room chat respectful and focused on the match.</li>
              </ul>
            </div>
          )}

          {gameId === 'minecraft' && (
            <div className="panel">
              <h3 className="side-title"><Gamepad2 size={17} /> Controls</h3>
              <ul className="how-to">
                <li><strong>WASD</strong> move · <strong>Space</strong> jump · <strong>Shift</strong> sneak</li>
                <li><strong>E</strong> inventory · <strong>1–9</strong> hotbar · <strong>F5</strong> camera</li>
                <li>Left-click break · right-click place/use</li>
                <li>Best experienced on desktop — 26.4 is the full Eaglercraft client.</li>
                <li>Signed-in Arcade Hub players can open Friends and chat without leaving the game.</li>
              </ul>
              <a className="btn btn-ghost btn-block btn-sm" style={{ marginTop: 10 }} href="https://github.com/bittuhere/eaglercraft" target="_blank" rel="noreferrer">Eaglercraft 26.4 source <ExternalLink size={14} /></a>
            </div>
          )}

          <AdUnit slot="gameSide" />
        </aside>
      </div>
    </div>
  )
}

// ── Minecraft embed (Eaglercraft 26.4: HTML + adjacent EPK resources) ──
function MinecraftEmbed({ fullscreenElementRef, onExit, onImmersiveChange, profile }) {
  const wrapRef = useRef(null)
  const iframeRef = useRef(null)
  const profileUidRef = useRef(profile?.uid)
  profileUidRef.current = profile?.uid
  const orientationSessionRef = useRef(null)
  const readyPollRef = useRef(null)
  const [phase, setPhase] = useState('loading') // loading | launching | ready | error
  const [bootStatus, setBootStatus] = useState('')
  const [errorReason, setErrorReason] = useState('frame')
  const [entered, setEntered] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [fullscreenError, setFullscreenError] = useState('')
  const [frameNonce, setFrameNonce] = useState(0)
  const src = useMemo(() => {
    const url = new URL(`${import.meta.env.BASE_URL}games/minecraft/index.html`, window.location.href)
    if (CONFIG.eaglerZeusWorkerUrl) url.searchParams.set('arcadeWorker', CONFIG.eaglerZeusWorkerUrl)
    return url.href
  }, [])

  useEffect(() => () => {
    if (readyPollRef.current) clearTimeout(readyPollRef.current)
    const session = orientationSessionRef.current
    orientationSessionRef.current = null
    void exitLandscapeMode(session)
  }, [])

  useEffect(() => {
    const onReady = (event) => {
      if (event.source !== iframeRef.current?.contentWindow || event.origin !== window.location.origin
        || event.data?.type !== 'eagler-client:ready') return
      try {
        const state = inspectEaglerReadiness(iframeRef.current?.contentDocument)
        if (state.state !== 'ready') return
      } catch { return }
      setPhase('ready')
      if (readyPollRef.current) clearTimeout(readyPollRef.current)
      readyPollRef.current = null
    }
    window.addEventListener('message', onReady)
    return () => window.removeEventListener('message', onReady)
  }, [])

  // Never read/store an ID token in the game page's localStorage. The optional
  // native Eagler gateway asks the host for a fresh token over same-origin
  // postMessage, and the host answers only for this exact iframe and user.
  useEffect(() => {
    const onTokenRequest = (event) => {
      const frame = iframeRef.current
      if (!frame) return
      void respondToEaglerTokenRequest(event, {
        frame,
        isCurrentFrame: () => iframeRef.current === frame,
        origin: window.location.origin,
        getProfileUid: () => profileUidRef.current,
        getCurrentUser: () => auth?.currentUser,
        firebaseConfigured: isFirebaseConfigured,
      })
    }
    window.addEventListener('message', onTokenRequest)
    return () => window.removeEventListener('message', onTokenRequest)
  }, [])

  useEffect(() => {
    const syncFullscreen = () => {
      const element = fullscreenElementRef?.current || wrapRef.current
      const active = document.fullscreenElement === element
        || document.webkitFullscreenElement === element
        || document.msFullscreenElement === element
      setIsFullscreen(active)
      onImmersiveChange?.(active)
      if (!active && orientationSessionRef.current) {
        const session = orientationSessionRef.current
        orientationSessionRef.current = null
        void exitLandscapeMode(session)
      }
    }
    const events = ['fullscreenchange', 'webkitfullscreenchange', 'MSFullscreenChange']
    events.forEach((eventName) => document.addEventListener(eventName, syncFullscreen))
    return () => events.forEach((eventName) => document.removeEventListener(eventName, syncFullscreen))
  }, [fullscreenElementRef, onImmersiveChange])

  const enterMinecraft = useCallback(async () => {
    setFullscreenError('')
    if (!isMobileDevice()) {
      orientationSessionRef.current = null
      setIsFullscreen(false)
      onImmersiveChange?.(true)
      setEntered(true)
      return
    }
    const element = fullscreenElementRef?.current || wrapRef.current
    const session = await enterLandscapeMode(element, { lockOrientation: true })
    orientationSessionRef.current = session
    setIsFullscreen(session.fullscreen)
    onImmersiveChange?.(session.fullscreen)
    setFullscreenError(session.orientationError || session.fullscreenError || '')
    setEntered(true)
  }, [fullscreenElementRef, onImmersiveChange])

  const exitMinecraft = useCallback(async () => {
    const session = orientationSessionRef.current
    orientationSessionRef.current = null
    await exitLandscapeMode(session)
    setIsFullscreen(false)
    onImmersiveChange?.(false)
    onExit?.()
  }, [onExit, onImmersiveChange])

  const handleFrameLoad = useCallback(() => {
    if (readyPollRef.current) clearTimeout(readyPollRef.current)
    const startedAt = Date.now()
    const pollReady = () => {
      const frame = iframeRef.current
      if (!frame) return
      try {
        const frameDocument = frame.contentDocument || frame.contentWindow?.document
        const state = inspectEaglerReadiness(frameDocument)
        if (state.status) setBootStatus(state.status)
        if (state.state === 'frame-error') {
          setErrorReason('frame')
          setPhase('error')
          readyPollRef.current = null
          return
        }
        if (state.state === 'error') {
          setErrorReason('boot')
          setPhase('error')
          readyPollRef.current = null
          return
        }
        if (state.state === 'ready') {
          setPhase('ready')
          readyPollRef.current = null
          return
        }
      } catch { /* direct, same-origin iframe is inspected when available */ }
      if (Date.now() - startedAt >= 300_000) {
        setErrorReason('boot-timeout')
        setPhase('error')
        readyPollRef.current = null
        return
      }
      readyPollRef.current = setTimeout(pollReady, 300)
    }
    setPhase((current) => current === 'error' ? current : 'launching')
    pollReady()
  }, [])

  const loadGame = useCallback(() => {
    if (readyPollRef.current) clearTimeout(readyPollRef.current)
    readyPollRef.current = null
    setBootStatus('')
    setErrorReason('frame')
    setPhase('loading')
    setFrameNonce((value) => value + 1)
  }, [])

  const loading = phase === 'loading' || phase === 'launching'

  return (
    <div className="minecraft-wrap" ref={wrapRef}>
      <button type="button" className="mc-exit-float" onClick={exitMinecraft} aria-label="Exit Minecraft and return to Games" title="Exit Minecraft">
        <span className="mc-exit-x" aria-hidden="true">×</span><span>EXIT</span>
      </button>
      {entered && fullscreenError && <p className="mc-fullscreen-error" role="status">{fullscreenError}</p>}

      <div className="minecraft-stage">
        <iframe
          key={frameNonce}
          ref={iframeRef}
          className="minecraft-frame"
          title="Minecraft 26.4 — Eaglercraft"
          src={src}
          style={{ opacity: phase === 'ready' || phase === 'error' ? 1 : 0 }}
          sandbox="allow-scripts allow-pointer-lock allow-same-origin allow-downloads"
          allow="fullscreen"
          onLoad={handleFrameLoad}
          onError={() => { setErrorReason('frame'); setPhase('error') }}
        />

        {loading && (
          <div className="mc-loader" role="status" aria-live="polite">
            <svg className="mc-pick" width="84" height="84" viewBox="0 0 64 64" aria-hidden="true">
              <g stroke="#0F0F17" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round">
                <path d="M6 30 L24 12 L58 12 L46 24 L22 24 L13 35 Z" fill="#B8C4D0" />
                <path d="M20 26 L8 50 L17 55 L31 32 Z" fill="#8A5A2B" />
              </g>
            </svg>
            <h3 className="mc-title">MINECRAFT 26.4</h3>
            <p className="mc-status">{phase === 'launching' ? (bootStatus || 'Starting Eaglercraft…') : 'Loading the client and its texture and sound packs…'}</p>
            <div className="mc-launch-state" aria-label="Loading Eaglercraft 26.4">
              <span className="mc-launch-spinner" aria-hidden="true" />
              <span>{phase === 'launching' ? 'The game is initializing' : 'Fetching the 26.4 game files'}</span>
            </div>
            <p className="mc-tip">The 26.4 client loads index.html, assets.epk and sounds.epk together. The browser caches these files for later visits.</p>
          </div>
        )}

        {phase === 'error' && (
          <div className="mc-loader mc-loader-error" role="alert">
            <AlertTriangle size={52} strokeWidth={1.6} className="mc-error-icon" />
            <h3 className="mc-title">{errorReason === 'frame' ? 'Could not open Minecraft' : 'Minecraft did not start'}</h3>
            <p className="mc-status">
              {errorReason === 'frame'
                ? 'The 26.4 client could not be loaded. Check the connection and confirm the HTML, assets.epk and sounds.epk files are deployed together.'
                : errorReason === 'boot-timeout'
                  ? 'The client did not reach its ready state within five minutes. Check that this tab stays open, then retry.'
                  : 'Eaglercraft reported a startup error. Retry the client or open it directly for more details.'}
            </p>
            <div className="mc-error-actions">
              <button className="btn btn-primary btn-lg" onClick={loadGame}><RefreshCw size={18} /> Retry client</button>
              <a className="btn btn-ghost" href={src} target="_blank" rel="noreferrer">Open directly <ExternalLink size={15} /></a>
            </div>
          </div>
        )}
        {!entered && phase !== 'error' && (
          <div className="mc-entry-prompt" role="region" aria-label={isMobileDevice() ? 'Start Minecraft in landscape fullscreen' : 'Start Minecraft in the full-screen game view'}>
            <div className="mc-entry-card">
              <span className="mc-entry-kicker">MINECRAFT · EAGLERCRAFT 26.4</span>
              <h2>Ready to explore?</h2>
              <p>{isMobileDevice()
                ? 'Enter fullscreen to play. On phones, Arcade Hub will request landscape when your browser allows it.'
                : 'Play in the full-screen game view. Desktop orientation will remain unchanged.'}</p>
              <button type="button" className="btn btn-primary btn-lg" onClick={enterMinecraft}>
                {isFullscreen ? 'RESUME MINECRAFT' : isMobileDevice() ? 'PLAY FULLSCREEN' : 'PLAY GAME'}
              </button>
              {fullscreenError && <p className="mc-entry-note" role="status">{fullscreenError}</p>}
            </div>
          </div>
        )}
        <MinecraftFriendsPanel profile={profile} />
      </div>
    </div>
  )
}
