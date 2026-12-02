// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package effects

import (
	"math"

	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/render"
)

// Bulbs draws spaced lights along u that independently twinkle in brightness
// and occasionally run along the strand to trade sockets with nearby bulbs of
// a different color.
//
// Colors are distributed in balanced bags of `colors` (repeat a color in the
// list to give it a larger share — e.g. 4 warm white, 3 red, 3 green for a
// 40/30/30 mix). When `order` is "shuffled" each bag is shuffled with an
// anti-clump pass; "repeat" lays them out in order.
//
// Swaps are completely deterministic from (t, seed) with no cross-frame state
// so any subset of pixels and any preview scrub time match the live house
// bit-for-bit. Sockets are partitioned into 16-bulb tiles running reversible
// half-epochs (20 forward swaps followed by 20 inverse swaps), alternating
// tile alignment by half a tile (8 sockets) between half-epochs so bulbs can
// swap across every seam with zero discontinuity at epoch boundaries.
func Bulbs() *render.Def {
	return &render.Def{
		ID:     "bulbs",
		Name:   "Bulbs",
		Coords: render.CoordU,
		Params: []render.Param{
			{Name: "colors", Type: render.TColors, Default: []any{
				"#000000/c0", "#e81e12", "#000000/c0", "#18b83c",
				"#000000/c0", "#e81e12", "#18b83c", "#000000/c0",
				"#e81e12", "#18b83c",
			}, Doc: "bulb colors; repeat a color to give it a larger share"},
			{Name: "order", Type: render.TEnum, Default: "shuffled", Enum: []string{"shuffled", "repeat"}, Doc: "how colors are arranged along the strand"},
			{Name: "width", Type: render.TLength, Default: "2 px physical", Doc: "size of each lit bulb"},
			{Name: "spacing", Type: render.TLength, Default: "0.43 m", Doc: "from one bulb center to the next"},
			{Name: "twinkle", Type: render.TFraction, Default: 0.6, Doc: "how much each bulb shimmers and glints"},
			{Name: "swaps", Type: render.TRate, Default: "0.5 /s", Doc: "how often bulbs run to trade places (per 16-bulb section)"},
			{Name: "swap_style", Type: render.TEnum, Default: "mix", Enum: []string{"mix", "pass", "tag", "shuffle"}, Doc: "how trading bulbs move"},
			{Name: "swap_cue", Type: render.TEnum, Default: "halo", Enum: []string{"halo", "crouch", "wink", "bright"}, Doc: "how bulbs signal before trading places"},
			{Name: "swap_cue_time", Type: render.TDuration, Default: "700 ms", Doc: "how long bulbs signal before trading places"},
			{Name: "swap_speed", Type: render.TSpeed, Default: "15 ft/s", Unsigned: true, Doc: "how fast running bulbs travel between sockets"},
			{Name: "tail", Type: render.TLength, Default: "1 ft", Doc: "short motion trail behind a running bulb"},
			{Name: "background", Type: render.TColor, Default: "#000000"},
			{Name: "overlay", Type: render.TBool, Default: false, Doc: "leave the dark space transparent instead of painting background"},
			{Name: "seed", Type: render.TSeed, Default: 0, Doc: "mixed with the layer's seed"},
		},
		New:  func() render.Effect { return render.Func(renderBulbs) },
		Gaps: render.Gaps{When: "overlay"},
	}
}

const (
	bulbTileSize = 16
	bulbHalfK    = 20

	swapKindPass    uint8 = 0
	swapKindTag     uint8 = 1
	swapKindShuffle uint8 = 2

	cueKindHalo   uint8 = 0
	cueKindCrouch uint8 = 1
	cueKindWink   uint8 = 2
	cueKindBright uint8 = 3
)

type bulbSwapOp struct {
	valid   bool
	kind    uint8
	a, b, c int
}

type bulbMover struct {
	posU    float64
	startU  float64 // starting socket position for true motion-fade persistence
	endU    float64 // destination socket position
	progU   float64 // normalized travel progress (>= 0; may exceed 1 during settle as trail finishes fading)
	runDur  float64 // travel leg duration in seconds
	col     color.Color
	bright  float64
	halo    float64 // 0..1 perceptual halo brightness on shoulder LEDs during pre-swap cue
	moving  bool    // true while gliding between sockets (smooth anti-aliased); false while resting in socket (crisp)
	hasFade bool    // true when motion-fade trail along [startU, posU] is active
}

type bulbTileState struct {
	valid      bool
	tileID     int64
	baseSocket int64
	colors     [bulbTileSize]int
	busy       [bulbTileSize]bool
	movers     [4]bulbMover
	nMovers    int
}

type bulbParams struct {
	cols        []color.Color
	shuffled    bool
	pitch       float64
	twinkle     float64
	swapsActive bool
	swapStyle   string
	swapCue     uint8
	swapCueTime float64
	swapSpeed   float64
	slotDur     float64
	slotStart   float64
	localT      float64
	cycleNum    int64
	halfEpoch   int
	tileShift   int64
	stepInHalf  int
	seed        uint64
	t           float64
}

func renderBulbs(ctx *render.Context, out []color.Color) {
	v := ctx.Params
	cols := v.Colors("colors")
	if len(cols) == 0 {
		cols = []color.Color{color.Black}
	}
	width := v.Length("width")
	spacing := v.Length("spacing")
	tailLen := v.Length("tail")
	twinkle := v.Fraction("twinkle")
	swapRate := v.Rate("swaps")
	swapSpeed := math.Abs(v.Speed("swap_speed"))
	bg := v.Color("background")
	overlay := v.Bool("overlay")
	seed := hash(ctx.Seed, v.Seed("seed"))

	pitch := spacing.Meters
	if !(pitch > 0) || math.IsInf(pitch, 0) || math.IsNaN(pitch) {
		fill := bg
		if overlay {
			fill = color.Transparent
		}
		for i := range out {
			out[i] = fill
		}
		return
	}

	hasDistinct := false
	for i := 1; i < len(cols); i++ {
		if cols[i] != cols[0] {
			hasDistinct = true
			break
		}
	}

	swapCue := cueKindHalo
	switch v.Enum("swap_cue") {
	case "crouch":
		swapCue = cueKindCrouch
	case "wink":
		swapCue = cueKindWink
	case "bright":
		swapCue = cueKindBright
	}
	swapCueTime := v.Duration("swap_cue_time")
	if math.IsNaN(swapCueTime) || math.IsInf(swapCueTime, 0) || swapCueTime < 0 {
		swapCueTime = 0
	}

	bp := bulbParams{
		cols:        cols,
		shuffled:    v.Enum("order") != "repeat",
		pitch:       pitch,
		twinkle:     twinkle,
		swapStyle:   v.Enum("swap_style"),
		swapCue:     swapCue,
		swapCueTime: swapCueTime,
		swapSpeed:   swapSpeed,
		seed:        seed,
		t:           ctx.T,
	}

	if swapRate > 0 && swapSpeed > 0 && hasDistinct && !math.IsInf(swapRate, 0) && !math.IsNaN(swapRate) {
		slotDur := 1.0 / swapRate
		slotF := math.Floor(ctx.T / slotDur)
		if !math.IsNaN(slotF) && !math.IsInf(slotF, 0) && slotF > -1e15 && slotF < 1e15 {
			slotIdx := int64(slotF)
			bp.swapsActive = true
			bp.slotDur = slotDur
			bp.slotStart = float64(slotIdx) * slotDur
			bp.localT = ctx.T - bp.slotStart
			cycleLen := int64(4 * bulbHalfK)
			cyclePos := mod(slotIdx, cycleLen)
			bp.cycleNum = (slotIdx - cyclePos) / cycleLen
			if cyclePos < int64(2*bulbHalfK) {
				bp.halfEpoch = 0
				bp.tileShift = 0
				bp.stepInHalf = int(cyclePos)
			} else {
				bp.halfEpoch = 1
				bp.tileShift = bulbTileSize / 2
				bp.stepInHalf = int(cyclePos - int64(2*bulbHalfK))
			}
		}
	}

	// Small 2-entry tile cache lives on the stack for this Render call only:
	// zero heap allocations, race-free, and hits >99% as pixels walk along u.
	var cache [2]bulbTileState
	cacheNext := 0
	getTile := func(tileID int64) *bulbTileState {
		if cache[0].valid && cache[0].tileID == tileID {
			return &cache[0]
		}
		if cache[1].valid && cache[1].tileID == tileID {
			return &cache[1]
		}
		slot := &cache[cacheNext]
		cacheNext ^= 1
		solveBulbTile(tileID, &bp, slot)
		return slot
	}

	// Precompute if width is an integer physical pixel count (e.g. "2 px physical")
	// so stationary bulbs match each run's actual pixel step cleanly.
	exactPx := 0.0
	if width.Measure == render.MeasurePhysical && ctx.Pitch > 0 {
		nPx := width.Meters / ctx.Pitch
		if rounded := math.Round(nPx); rounded >= 1 && math.Abs(nPx-rounded) < 0.05 {
			exactPx = rounded
		}
	}

	for i := range out {
		u := float64(ctx.U[i])
		st := stretchAt(ctx, i)
		pixStep := footprint(ctx, i)
		w := width.InU(st)
		if exactPx > 0 && pixStep > 0 {
			w = exactPx * pixStep
		}
		if w < 0 {
			w = 0
		}
		if w > pitch {
			w = pitch
		}
		tl := tailLen.InU(st)
		if tl < 0 {
			tl = 0
		}
		fw := 0.0
		if ctx.Smooth && pixStep >= pitch*1e-6 {
			fw = pixStep
		}
		halfW := w * 0.5
		reach := halfW + fw*0.5

		var lit color.Color
		var covSum float32

		// 1. Stationary sockets whose bulb body covers pixel i.
		// Stationary bulbs use crisp half-open sampling so a 2 px bulb always
		// lights a consistent 2 LEDs instead of anti-aliasing across 2 or 3.
		kLo := int64(math.Floor((u - halfW) / pitch))
		kHi := int64(math.Floor((u + halfW) / pitch))
		for k := kLo; k <= kHi; k++ {
			tID := bulbFloorDiv(k-bp.tileShift, bulbTileSize)
			ts := getTile(tID)
			idx := int(k - ts.baseSocket)
			if ts.busy[idx] {
				continue
			}
			center := (float64(k) + 0.5) * pitch
			if !bulbStationaryLit(u, center, halfW, pixStep) {
				continue
			}
			br := bulbTwinkleLevel(k, bp.t, bp.twinkle, bp.seed)
			scale := perceived(br)
			lit = add(lit, cols[ts.colors[idx]], scale)
			covSum += 1
		}

		// 2. Active movers in the pixel's tile (and adjacent tile if within tail/halo reach of seam).
		if bp.swapsActive {
			persistDur := 0.0
			if tl > 0 && bp.swapSpeed > 0 {
				persistDur = tl / bp.swapSpeed
			}
			haloExtra := pixStep
			if haloExtra <= 0 {
				haloExtra = halfW
			}
			mReach := reach + math.Max(tl*2, haloExtra)
			kMLo := int64(math.Floor((u - mReach) / pitch))
			kMHi := int64(math.Floor((u + mReach) / pitch))
			tLo := bulbFloorDiv(kMLo-bp.tileShift, bulbTileSize)
			tHi := bulbFloorDiv(kMHi-bp.tileShift, bulbTileSize)
			for tID := tLo; tID <= tHi; tID++ {
				ts := getTile(tID)
				for m := range ts.nMovers {
					mv := &ts.movers[m]
					var cov float64
					if mv.moving {
						cov = bulbBodyCov(u, fw, mv.posU, halfW)
					} else if bulbStationaryLit(u, mv.posU, halfW, pixStep) {
						cov = 1
					} else if mv.halo > 0 && bulbStationaryLit(u, mv.posU, halfW+haloExtra, pixStep) {
						cov = float64(perceived(mv.halo))
					}
					if mv.hasFade && persistDur > 0 {
						if tCov := bulbMotionFadeCov(u, mv, halfW, persistDur); tCov > cov {
							cov = tCov
						}
					}
					if cov <= 0 {
						continue
					}
					scale := float32(cov) * perceived(mv.bright)
					lit = add(lit, mv.col, scale)
					covSum += float32(cov)
				}
			}
		}

		alpha := clamp01(covSum)
		if overlay {
			if alpha <= 0 {
				out[i] = color.Transparent
			} else {
				inv := 1 / alpha
				out[i] = color.Color{
					R: clamp01(lit.R * inv),
					G: clamp01(lit.G * inv),
					B: clamp01(lit.B * inv),
					W: clamp01(lit.W * inv),
					A: alpha,
				}
			}
		} else {
			keep := 1 - alpha
			out[i] = color.Color{
				R: clamp01(bg.R*keep + lit.R),
				G: clamp01(bg.G*keep + lit.G),
				B: clamp01(bg.B*keep + lit.B),
				W: clamp01(bg.W*keep + lit.W),
				A: 1,
			}
		}
	}
}

func solveBulbTile(tileID int64, bp *bulbParams, st *bulbTileState) {
	st.valid = true
	st.tileID = tileID
	st.baseSocket = tileID*bulbTileSize + bp.tileShift
	st.busy = [bulbTileSize]bool{}
	st.nMovers = 0

	for j := range bulbTileSize {
		st.colors[j] = bulbBaseColorIndex(st.baseSocket+int64(j), bp.cols, bp.shuffled, bp.seed)
	}
	if !bp.swapsActive {
		return
	}

	tileSeed := hash(bp.seed, uint64(bp.cycleNum), uint64(bp.halfEpoch), uint64(tileID), 0x574150)

	var fwd [bulbHalfK]bulbSwapOp
	fwdLimit := bp.stepInHalf + 1
	if fwdLimit > bulbHalfK {
		fwdLimit = bulbHalfK
	}
	for s := range fwdLimit {
		op := pickBulbSwap(tileSeed, s, &st.colors, bp.cols, bp.swapStyle)
		fwd[s] = op
		if s < bp.stepInHalf {
			applyBulbSwap(&st.colors, op)
		} else {
			animateBulbSwap(tileSeed, s, op, bp, st)
			return
		}
	}

	// Second half of half-epoch: replay exact inverses in reverse order so every
	// socket returns smoothly to its base color by the half-epoch boundary.
	for r := bulbHalfK; r <= bp.stepInHalf; r++ {
		src := 2*bulbHalfK - 1 - r
		op := invertBulbSwap(fwd[src], tileSeed, r, bp.swapStyle)
		if r < bp.stepInHalf {
			applyBulbSwap(&st.colors, op)
		} else {
			animateBulbSwap(tileSeed, r, op, bp, st)
			return
		}
	}
}

func pickBulbSwap(tileSeed uint64, step int, tileCols *[bulbTileSize]int, cols []color.Color, style string) bulbSwapOp {
	kind := swapKindPass
	switch style {
	case "pass":
		kind = swapKindPass
	case "tag":
		kind = swapKindTag
	case "shuffle":
		kind = swapKindShuffle
	default: // "mix"
		r := unit(hash(tileSeed, uint64(step), 1))
		switch {
		case r < 0.54:
			kind = swapKindPass
		case r < 0.89:
			kind = swapKindTag
		default:
			kind = swapKindShuffle
		}
	}

	for attempt := range 16 {
		h := hash(tileSeed, uint64(step), uint64(attempt), 10)
		a := int(h % bulbTileSize)
		colA := cols[tileCols[a]]

		if kind == swapKindShuffle {
			const maxSpan = 4
			var near [2 * maxSpan]int
			nNear := 0
			lo := max(0, a-maxSpan)
			hi := min(bulbTileSize-1, a+maxSpan)
			for j := lo; j <= hi; j++ {
				if j != a {
					near[nNear] = j
					nNear++
				}
			}
			if nNear < 2 {
				continue
			}
			h2 := hash(h, 1)
			bi := int(h2 % uint64(nNear))
			ci := int((h2 / uint64(nNear)) % uint64(nNear-1))
			if ci >= bi {
				ci++
			}
			b, c := near[bi], near[ci]
			colB, colC := cols[tileCols[b]], cols[tileCols[c]]
			if colA == colB && colB == colC {
				continue
			}
			// Require at least two of the three moves to visibly change color.
			diff := 0
			if colA != colB {
				diff++
			}
			if colB != colC {
				diff++
			}
			if colC != colA {
				diff++
			}
			if diff < 2 {
				continue
			}
			return bulbSwapOp{valid: true, kind: swapKindShuffle, a: a, b: b, c: c}
		}

		maxSpan := 3
		if unit(hash(h, 2)) < 0.22 {
			maxSpan = 5
		}
		var cands [10]int
		nCand := 0
		lo := max(0, a-maxSpan)
		hi := min(bulbTileSize-1, a+maxSpan)
		for j := lo; j <= hi; j++ {
			if j != a && cols[tileCols[j]] != colA {
				cands[nCand] = j
				nCand++
			}
		}
		if nCand > 0 {
			b := cands[int(hash(h, 3)%uint64(nCand))]
			return bulbSwapOp{valid: true, kind: kind, a: a, b: b}
		}
	}

	// Deterministic fallback scan so sparse palettes still find a valid pair.
	for a := range bulbTileSize {
		colA := cols[tileCols[a]]
		hi := min(bulbTileSize-1, a+5)
		for b := a + 1; b <= hi; b++ {
			if cols[tileCols[b]] != colA {
				if kind == swapKindShuffle {
					kind = swapKindPass
				}
				return bulbSwapOp{valid: true, kind: kind, a: a, b: b}
			}
		}
	}
	return bulbSwapOp{}
}

func invertBulbSwap(op bulbSwapOp, tileSeed uint64, step int, style string) bulbSwapOp {
	if !op.valid {
		return op
	}
	if op.kind == swapKindShuffle {
		// Inverse of a->b->c->a is a->c->b->a.
		op.b, op.c = op.c, op.b
		return op
	}
	// Pair swaps are self-inverse; pick a fresh pass/tag style on the return
	// half when in mix mode so it feels spontaneous rather than mirrored.
	if style == "mix" {
		if unit(hash(tileSeed, uint64(step), 2)) < 0.58 {
			op.kind = swapKindPass
		} else {
			op.kind = swapKindTag
		}
	}
	if hash(tileSeed, uint64(step), 3)&1 == 1 {
		op.a, op.b = op.b, op.a
	}
	return op
}

func applyBulbSwap(tileCols *[bulbTileSize]int, op bulbSwapOp) {
	if !op.valid {
		return
	}
	if op.kind == swapKindShuffle {
		c0, c1, c2 := tileCols[op.a], tileCols[op.b], tileCols[op.c]
		tileCols[op.b] = c0
		tileCols[op.c] = c1
		tileCols[op.a] = c2
		return
	}
	tileCols[op.a], tileCols[op.b] = tileCols[op.b], tileCols[op.a]
}

func animateBulbSwap(tileSeed uint64, step int, op bulbSwapOp, bp *bulbParams, st *bulbTileState) {
	if !op.valid {
		return
	}
	posOf := func(idx int) float64 {
		return (float64(st.baseSocket+int64(idx)) + 0.5) * bp.pitch
	}
	posA, posB := posOf(op.a), posOf(op.b)

	anticipate := bp.swapCueTime
	settle := 0.18
	var runDur, legDur, tagPause, totalDur float64

	switch op.kind {
	case swapKindShuffle:
		posC := posOf(op.c)
		dist := math.Max(math.Abs(posA-posB), math.Max(math.Abs(posB-posC), math.Abs(posC-posA)))
		runDur = 0.30 + dist/bp.swapSpeed
		totalDur = anticipate + runDur + settle
	case swapKindTag:
		dist := math.Abs(posA - posB)
		legDur = 0.16 + dist/(bp.swapSpeed*1.25)
		tagPause = 0.08
		totalDur = anticipate + legDur + tagPause + legDur + settle
	default: // swapKindPass
		dist := math.Abs(posA - posB)
		runDur = 0.24 + dist/bp.swapSpeed
		totalDur = anticipate + runDur + settle
	}

	// Fit cleanly inside the slot with breathing room at both ends so adjacent
	// slots never clip or jump.
	maxDur := bp.slotDur * 0.92
	if totalDur > maxDur {
		k := maxDur / totalDur
		anticipate *= k
		runDur *= k
		legDur *= k
		tagPause *= k
		settle *= k
		totalDur = maxDur
	}

	slack := bp.slotDur - totalDur
	startDelay := unit(hash(tileSeed, uint64(step), 4)) * slack
	elapsed := bp.localT - startDelay

	if elapsed < 0 {
		return // hasn't started yet; bulbs stay in pre-swap colors
	}
	if elapsed >= totalDur {
		applyBulbSwap(&st.colors, op)
		return // already landed; bulbs rest in post-swap colors
	}

	tStart := bp.slotStart + startDelay
	tEnd := tStart + totalDur
	colA := bp.cols[st.colors[op.a]]
	colB := bp.cols[st.colors[op.b]]

	switch op.kind {
	case swapKindPass:
		st.busy[op.a] = true
		st.busy[op.b] = true
		if elapsed < anticipate {
			p := elapsed / anticipate
			bA0 := bulbTwinkleLevel(st.baseSocket+int64(op.a), tStart, bp.twinkle, bp.seed)
			bB0 := bulbTwinkleLevel(st.baseSocket+int64(op.b), tStart, bp.twinkle, bp.seed)
			st.movers[0] = bulbCueMover(posA, colA, bA0, p, bp.swapCue)
			st.movers[1] = bulbCueMover(posB, colB, bB0, p, bp.swapCue)
			st.nMovers = 2
		} else if elapsed < anticipate+runDur {
			u := (elapsed - anticipate) / runDur
			e := easeInOutCubic(u)
			st.movers[0] = bulbMover{posU: lerpFloat(posA, posB, e), startU: posA, endU: posB, progU: u, runDur: runDur, col: colA, bright: 1.0, moving: true, hasFade: true}
			st.movers[1] = bulbMover{posU: lerpFloat(posB, posA, e), startU: posB, endU: posA, progU: u, runDur: runDur, col: colB, bright: 1.0, moving: true, hasFade: true}
			st.nMovers = 2
		} else {
			u := (elapsed - anticipate - runDur) / settle
			s := smoothstep(u)
			prog := (elapsed - anticipate) / runDur
			// A landed in B's socket; B landed in A's socket. Let any residual
			// motion fade behind the landing socket finish decaying cleanly.
			bInB := lerpFloat(1.0, bulbTwinkleLevel(st.baseSocket+int64(op.b), tEnd, bp.twinkle, bp.seed), s)
			bInA := lerpFloat(1.0, bulbTwinkleLevel(st.baseSocket+int64(op.a), tEnd, bp.twinkle, bp.seed), s)
			st.movers[0] = bulbMover{posU: posB, startU: posA, endU: posB, progU: prog, runDur: runDur, col: colA, bright: bInB, hasFade: true}
			st.movers[1] = bulbMover{posU: posA, startU: posB, endU: posA, progU: prog, runDur: runDur, col: colB, bright: bInA, hasFade: true}
			st.nMovers = 2
		}

	case swapKindTag:
		tLeg1End := anticipate + legDur
		tTagEnd := tLeg1End + tagPause
		tLeg2End := tTagEnd + legDur
		if elapsed < anticipate {
			st.busy[op.a] = true
			p := elapsed / anticipate
			bA0 := bulbTwinkleLevel(st.baseSocket+int64(op.a), tStart, bp.twinkle, bp.seed)
			st.movers[0] = bulbCueMover(posA, colA, bA0, p, bp.swapCue)
			st.nMovers = 1
		} else if elapsed < tLeg1End {
			st.busy[op.a] = true
			u := (elapsed - anticipate) / legDur
			e := easeInOutCubic(u)
			st.movers[0] = bulbMover{posU: lerpFloat(posA, posB, e), startU: posA, endU: posB, progU: u, runDur: legDur, col: colA, bright: 1.0, moving: true, hasFade: true}
			st.nMovers = 1
		} else if elapsed < tTagEnd {
			st.busy[op.a] = true
			st.busy[op.b] = true
			prog1 := (elapsed - anticipate) / legDur
			// Additive tag flash at B's socket as A claims B's spot and launches B!
			st.movers[0] = bulbMover{posU: posB, startU: posA, endU: posB, progU: prog1, runDur: legDur, col: colA, bright: 0.92, hasFade: true}
			st.movers[1] = bulbMover{posU: posB, col: colB, bright: 0.92}
			st.nMovers = 2
		} else if elapsed < tLeg2End {
			st.busy[op.a] = true
			st.busy[op.b] = true
			u := (elapsed - tTagEnd) / legDur
			e := easeInOutCubic(u)
			// A settles smoothly into B's socket while B shoots back to A's empty socket.
			tLeg2Abs := tStart + tLeg2End
			bInB := lerpFloat(0.95, bulbTwinkleLevel(st.baseSocket+int64(op.b), tLeg2Abs, bp.twinkle, bp.seed), smoothstep(u))
			st.movers[0] = bulbMover{posU: posB, col: colA, bright: bInB}
			st.movers[1] = bulbMover{posU: lerpFloat(posB, posA, e), startU: posB, endU: posA, progU: u, runDur: legDur, col: colB, bright: 1.0, moving: true, hasFade: true}
			st.nMovers = 2
		} else {
			st.busy[op.a] = true
			st.busy[op.b] = true
			u := (elapsed - tLeg2End) / settle
			s := smoothstep(u)
			prog2 := (elapsed - tTagEnd) / legDur
			bInB := bulbTwinkleLevel(st.baseSocket+int64(op.b), bp.t, bp.twinkle, bp.seed)
			bInA := lerpFloat(1.0, bulbTwinkleLevel(st.baseSocket+int64(op.a), tEnd, bp.twinkle, bp.seed), s)
			st.movers[0] = bulbMover{posU: posB, col: colA, bright: bInB}
			st.movers[1] = bulbMover{posU: posA, startU: posB, endU: posA, progU: prog2, runDur: legDur, col: colB, bright: bInA, hasFade: true}
			st.nMovers = 2
		}

	case swapKindShuffle:
		posC := posOf(op.c)
		colC := bp.cols[st.colors[op.c]]
		st.busy[op.a] = true
		st.busy[op.b] = true
		st.busy[op.c] = true
		if elapsed < anticipate {
			p := elapsed / anticipate
			bA0 := bulbTwinkleLevel(st.baseSocket+int64(op.a), tStart, bp.twinkle, bp.seed)
			bB0 := bulbTwinkleLevel(st.baseSocket+int64(op.b), tStart, bp.twinkle, bp.seed)
			bC0 := bulbTwinkleLevel(st.baseSocket+int64(op.c), tStart, bp.twinkle, bp.seed)
			st.movers[0] = bulbCueMover(posA, colA, bA0, p, bp.swapCue)
			st.movers[1] = bulbCueMover(posB, colB, bB0, p, bp.swapCue)
			st.movers[2] = bulbCueMover(posC, colC, bC0, p, bp.swapCue)
			st.nMovers = 3
		} else if elapsed < anticipate+runDur {
			u := (elapsed - anticipate) / runDur
			e := easeInOutCubic(u)
			st.movers[0] = bulbMover{posU: lerpFloat(posA, posB, e), startU: posA, endU: posB, progU: u, runDur: runDur, col: colA, bright: 1.0, moving: true, hasFade: true}
			st.movers[1] = bulbMover{posU: lerpFloat(posB, posC, e), startU: posB, endU: posC, progU: u, runDur: runDur, col: colB, bright: 1.0, moving: true, hasFade: true}
			st.movers[2] = bulbMover{posU: lerpFloat(posC, posA, e), startU: posC, endU: posA, progU: u, runDur: runDur, col: colC, bright: 1.0, moving: true, hasFade: true}
			st.nMovers = 3
		} else {
			s := smoothstep((elapsed - anticipate - runDur) / settle)
			prog := (elapsed - anticipate) / runDur
			st.movers[0] = bulbMover{posU: posB, startU: posA, endU: posB, progU: prog, runDur: runDur, col: colA, bright: lerpFloat(1.0, bulbTwinkleLevel(st.baseSocket+int64(op.b), tEnd, bp.twinkle, bp.seed), s), hasFade: true}
			st.movers[1] = bulbMover{posU: posC, startU: posB, endU: posC, progU: prog, runDur: runDur, col: colB, bright: lerpFloat(1.0, bulbTwinkleLevel(st.baseSocket+int64(op.c), tEnd, bp.twinkle, bp.seed), s), hasFade: true}
			st.movers[2] = bulbMover{posU: posA, startU: posC, endU: posA, progU: prog, runDur: runDur, col: colC, bright: lerpFloat(1.0, bulbTwinkleLevel(st.baseSocket+int64(op.a), tEnd, bp.twinkle, bp.seed), s), hasFade: true}
			st.nMovers = 3
		}
	}
}

// bulbCueMover builds a stationary pre-swap cue mover at normalized progress
// p in [0, 1] before the bulb launches out of its socket.
func bulbCueMover(posU float64, col color.Color, startBr, p float64, cue uint8) bulbMover {
	switch cue {
	case cueKindHalo:
		br := lerpFloat(startBr, 1.0, smoothstep(p/0.25))
		var halo float64
		switch {
		case p < 0.30:
			halo = 0.85 * smoothstep(p/0.30)
		case p < 0.86:
			halo = 0.85
		default:
			halo = 0.85 * (1 - smoothstep((p-0.86)/0.14))
		}
		return bulbMover{posU: posU, col: col, bright: br, halo: halo}

	case cueKindCrouch:
		var br, spark float64
		switch {
		case p < 0.18:
			br = lerpFloat(startBr, 0.08, smoothstep(p/0.18))
		case p < 0.36:
			br = 0.08
		case p < 0.48:
			s := smoothstep((p - 0.36) / 0.12)
			br = lerpFloat(0.08, 1.0, s)
			spark = s
		default:
			br = 1.0
			if p < 0.55 {
				spark = 1.0
			} else {
				spark = 1.0 - smoothstep((p-0.55)/0.45)
			}
		}
		if spark > 0 {
			col.W = clamp01(col.W + float32(0.45*spark))
		}
		return bulbMover{posU: posU, col: col, bright: br}

	case cueKindWink:
		var br float64
		switch {
		case p < 0.14:
			br = lerpFloat(startBr, 1.0, smoothstep(p/0.14))
		case p < 0.40:
			d := math.Sin(((p - 0.14) / 0.26) * math.Pi)
			br = 1.0 - 0.90*d*d
		case p < 0.50:
			br = 1.0
		case p < 0.76:
			d := math.Sin(((p - 0.50) / 0.26) * math.Pi)
			br = 1.0 - 0.90*d*d
		default:
			br = 1.0
		}
		return bulbMover{posU: posU, col: col, bright: br}

	default: // cueKindBright
		br := lerpFloat(startBr, 1.0, smoothstep(p/0.25))
		return bulbMover{posU: posU, col: col, bright: br}
	}
}

// bulbBaseColorIndex returns socket k's base color index in cols. In shuffled
// mode, sockets are grouped into balanced bags of len(cols) so the exact color
// ratio holds evenly across every section of the strand, with an anti-clump
// pass to avoid adjacent duplicates.
func bulbBaseColorIndex(k int64, cols []color.Color, shuffled bool, seed uint64) int {
	n := len(cols)
	if n <= 1 {
		return 0
	}
	if !shuffled {
		return int(mod(k, int64(n)))
	}
	bag := bulbFloorDiv(k, int64(n))
	pos := int(k - bag*int64(n))

	var stackBuf [32]int
	var perm []int
	if n <= len(stackBuf) {
		perm = stackBuf[:n]
	} else {
		perm = make([]int, n)
	}
	for i := range n {
		perm[i] = i
	}
	bagSeed := hash(seed, uint64(bag), 0x424147)
	for i := n - 1; i > 0; i-- {
		j := int(hash(bagSeed, uint64(i)) % uint64(i+1))
		perm[i], perm[j] = perm[j], perm[i]
	}
	// Anti-clump: avoid identical adjacent colors inside the bag when possible.
	for i := 1; i < n; i++ {
		if cols[perm[i]] == cols[perm[i-1]] {
			for j := i + 1; j < n; j++ {
				if cols[perm[j]] != cols[perm[i-1]] {
					perm[i], perm[j] = perm[j], perm[i]
					break
				}
			}
		}
	}
	return perm[pos]
}

// bulbTwinkleLevel returns the perceptual brightness (0..1) of socket k at
// time t: two organic shimmering waves plus frequent bright glints and quick
// tree-light wink dips.
func bulbTwinkleLevel(k int64, t, twinkle float64, seed uint64) float64 {
	if twinkle <= 0 {
		return 1.0
	}
	h1 := hash(seed, uint64(k), 101)
	h2 := hash(seed, uint64(k), 202)
	// Keep periods exact and reduce t modulo period for full precision at Unix epoch.
	p1 := 1.6 + unit(h1)*1.8 // 1.6–3.4 s
	p2 := 0.75 + unit(h2)*1.05 // 0.75–1.8 s
	ph1 := unit(hash(h1, 1)) * 2 * math.Pi
	ph2 := unit(hash(h2, 1)) * 2 * math.Pi
	w1 := math.Sin(math.Mod(t, p1)/p1*2*math.Pi + ph1)
	w2 := math.Sin(math.Mod(t, p2)/p2*2*math.Pi + ph2)

	// Base sits lower with more twinkle so both bright glints and dips read clearly
	// outdoors at night.
	base := 1.0 - 0.48*twinkle
	br := base + (0.55*w1+0.45*w2)*(0.36*twinkle)

	// Frequent crisp bright glints and quick incandescent-style wink dips.
	const glintWindow = 2.8
	const glintDur = 0.30
	glintPhase := unit(hash(seed, uint64(k), 303)) * glintWindow
	shifted := t + glintPhase
	win := int64(math.Floor(shifted / glintWindow))
	if unit(hash(seed, uint64(k), uint64(win), 404)) < 0.80*twinkle {
		inWin := shifted - float64(win)*glintWindow
		start := unit(hash(seed, uint64(k), uint64(win), 505)) * (glintWindow - glintDur)
		dt := inWin - start
		if dt >= 0 && dt <= glintDur {
			g := math.Sin((dt / glintDur) * math.Pi)
			if unit(hash(seed, uint64(k), uint64(win), 606)) < 0.55 {
				br += g * g * (0.60 * twinkle) // bright sparkle glint
			} else {
				br -= g * g * (0.52 * twinkle) // quick tree-light wink dip
			}
		}
	}
	if br < 0.14 {
		return 0.14
	}
	if br > 1.0 {
		return 1.0
	}
	return br
}

// bulbStationaryLit uses crisp half-open point sampling with a tiny irrational
// sub-pixel tie-breaker (~0.003 px) so rational spacings (such as 0.43 m on a
// 60 LED/m strip) never straddle a float32 lattice tie and drop or gain an LED.
func bulbStationaryLit(u, center, halfW, pixStep float64) bool {
	if halfW <= 0 {
		return false
	}
	c := center + 0.00314159*pixStep
	return u >= c-halfW && u < c+halfW
}

func bulbBodyCov(u, fw, center, halfW float64) float64 {
	if halfW <= 0 {
		return 0
	}
	if fw <= 0 {
		if math.Abs(u-center) <= halfW {
			return 1
		}
		return 0
	}
	lo := math.Max(u-fw*0.5, center-halfW)
	hi := math.Min(u+fw*0.5, center+halfW)
	if hi <= lo {
		return 0
	}
	return (hi - lo) / fw
}

// bulbMotionFadeCov computes true motion-fade persistence strictly along the
// path the bulb has already swept from startU toward endU. Pixels behind the
// starting socket (never visited) always return 0; visited pixels fade smoothly
// based on the exact time elapsed since the bulb's trailing edge passed them.
func bulbMotionFadeCov(u float64, mv *bulbMover, halfW, persistDur float64) float64 {
	if persistDur <= 0 || mv.runDur <= 0 || mv.progU <= 0 {
		return 0
	}
	span := mv.endU - mv.startU
	dist := math.Abs(span)
	if dist < 1e-6 {
		return 0
	}
	dir := signFloat(span) // +1 moving toward +u, -1 moving toward -u
	// Progress fraction at which the bulb's trailing edge passed pixel u:
	//   trailingEdge(e) = startU + e*span - dir*halfW = u
	//   => e = ((u - startU)*dir + halfW) / dist
	eLeave := ((u-mv.startU)*dir + halfW) / dist
	if eLeave < 0 || eLeave >= 1 {
		return 0 // strictly behind starting socket or past destination
	}
	eNow := 1.0
	if mv.progU < 1 {
		eNow = easeInOutCubic(mv.progU)
	}
	if eLeave >= eNow {
		return 0 // not yet left by the bulb's trailing edge
	}
	uLeave := invEaseInOutCubic(eLeave)
	age := (mv.progU - uLeave) * mv.runDur
	if age <= 0 || age >= persistDur {
		return 0
	}
	f := 1 - age/persistDur
	return f * f * 0.55
}

func invEaseInOutCubic(e float64) float64 {
	if e <= 0 {
		return 0
	}
	if e >= 1 {
		return 1
	}
	if e < 0.5 {
		return math.Cbrt(e * 0.25)
	}
	return 1 - math.Cbrt((1-e)*0.25)
}

func bulbFloorDiv(a, b int64) int64 {
	q := a / b
	if (a^b) < 0 && a%b != 0 {
		q--
	}
	return q
}

func easeInOutCubic(t float64) float64 {
	if t < 0.5 {
		return 4 * t * t * t
	}
	x := -2*t + 2
	return 1 - x*x*x*0.5
}

func smoothstep(t float64) float64 {
	if t <= 0 {
		return 0
	}
	if t >= 1 {
		return 1
	}
	return t * t * (3 - 2*t)
}

func lerpFloat(a, b, t float64) float64 { return a + (b-a)*t }

func signFloat(x float64) float64 {
	if x > 0 {
		return 1
	}
	if x < 0 {
		return -1
	}
	return 0
}

func clamp01(x float32) float32 {
	if x < 0 {
		return 0
	}
	if x > 1 {
		return 1
	}
	return x
}
