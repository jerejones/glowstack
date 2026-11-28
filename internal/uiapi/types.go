// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"github.com/jerejones/glowstack/internal/uiapi/site"
	"github.com/jerejones/glowstack/internal/uiapi/wire"
)

const (
	ConditionWorking  = site.ConditionWorking
	ConditionNotWired = site.ConditionNotWired
	ConditionRepair   = site.ConditionRepair
	ConditionReplace  = site.ConditionReplace
	GroupPrefix       = site.GroupPrefix
	NoStrip           = site.NoStrip
)

// Wire DTO types live in internal/uiapi/wire so uiapi subpackages can share
// them without circular imports. Re-exported here as aliases for package
// callers, tests, and tsgen.

var (
	SettingLabels = wire.SettingLabels
	Wire          = wire.Wire
)

type (
	ServerInfo         = wire.ServerInfo
	ErrorReply         = wire.ErrorReply
	ErrorDetail        = wire.ErrorDetail
	Site               = wire.Site
	Place              = wire.Place
	Group              = wire.Group
	Zone               = wire.Zone
	Column             = wire.Column
	Strip              = wire.Strip
	Rung               = wire.Rung
	Controller         = wire.Controller
	ControllerOutput   = wire.ControllerOutput
	Point              = wire.Point
	Travel             = wire.Travel
	TravelFallback     = wire.TravelFallback
	TravelHandle       = wire.TravelHandle
	TravelPath         = wire.TravelPath
	PathView           = wire.PathView
	PathStrip          = wire.PathStrip
	PathPiece          = wire.PathPiece
	PathJoin           = wire.PathJoin
	TravelDraft        = wire.TravelDraft
	TravelDiscard      = wire.TravelDiscard
	PathDraft          = wire.PathDraft
	TravelPiece        = wire.TravelPiece
	TravelGap          = wire.TravelGap
	TravelPoint        = wire.TravelPoint
	TravelLight        = wire.TravelLight
	SiteNode           = wire.SiteNode
	Pattern            = wire.Pattern
	WLEDEffect         = wire.WLEDEffect
	Setting            = wire.Setting
	Palette            = wire.Palette
	Stop               = wire.Stop
	Camera             = wire.Camera
	Scene              = wire.Scene
	SceneLayer         = wire.SceneLayer
	Plan               = wire.Plan
	SessionRequest     = wire.SessionRequest
	SessionReply       = wire.SessionReply
	StateMessage       = wire.StateMessage
	Topics             = wire.Topics
	WorkshopTopics     = wire.WorkshopTopics
	Health             = wire.Health
	Need               = wire.Need
	ControllerHealth   = wire.ControllerHealth
	ControllerDraw     = wire.ControllerDraw
	StripDraw          = wire.StripDraw
	OutputDraw         = wire.OutputDraw
	ControllerFrames   = wire.ControllerFrames
	LastFigures        = wire.LastFigures
	StripGroup         = wire.StripGroup
	ConditionStrips    = wire.ConditionStrips
	HouseFrames        = wire.HouseFrames
	MinuteFrames       = wire.MinuteFrames
	Change             = wire.Change
	Wrote              = wire.Wrote
	WroteGroup         = wire.WroteGroup
	Touch              = wire.Touch
	Source             = wire.Source
	House              = wire.House
	HouseZone          = wire.HouseZone
	HousePlace         = wire.HousePlace
	Power              = wire.Power
	LookPower          = wire.LookPower
	ControllerPower    = wire.ControllerPower
	Held               = wire.Held
	PowerLimit         = wire.PowerLimit
	HouseLook          = wire.HouseLook
	LookName           = wire.LookName
	NotShowing         = wire.NotShowing
	About              = wire.About
	SeeThrough         = wire.SeeThrough
	Where              = wire.Where
	PlaceRef           = wire.PlaceRef
	Strips             = wire.Strips
	StripState         = wire.StripState
	Dimmers            = wire.Dimmers
	Dimmer             = wire.Dimmer
	ZoneDimmer         = wire.ZoneDimmer
	Library            = wire.Library
	LibraryShow        = wire.LibraryShow
	LibraryLook        = wire.LibraryLook
	Presence           = wire.Presence
	ScreenInfo         = wire.ScreenInfo
	Active             = wire.Active
	WatchingMessage    = wire.WatchingMessage
	PingMessage        = wire.PingMessage
	PongMessage        = wire.PongMessage
	Freshness          = wire.Freshness
	CheckRequest       = wire.CheckRequest
	CheckReply         = wire.CheckReply
	CommandRequest     = wire.CommandRequest
	CommandReply       = wire.CommandReply
	RaisedDimmer       = wire.RaisedDimmer
	LookRef            = wire.LookRef
	DimmerSet          = wire.DimmerSet
	LookChange         = wire.LookChange
	PlaceSet           = wire.PlaceSet
	LifetimeSet        = wire.LifetimeSet
	WallEnd            = wire.WallEnd
	LookTakeOff        = wire.LookTakeOff
	QuickLight         = wire.QuickLight
	PlaceRename        = wire.PlaceRename
	PlaceAlso          = wire.PlaceAlso
	PlaceMove          = wire.PlaceMove
	PlaceGroupSet      = wire.PlaceGroupSet
	ShownGroup         = wire.ShownGroup
	PlaceUngroup       = wire.PlaceUngroup
	TravelSave         = wire.TravelSave
	TravelRename       = wire.TravelRename
	TravelID           = wire.TravelID
	TravelDuplicate    = wire.TravelDuplicate
	TravelMove         = wire.TravelMove
	ControllerMarkOff  = wire.ControllerMarkOff
	ConflictSettle     = wire.ConflictSettle
	Undo               = wire.Undo
	Redo               = wire.Redo
	DimmerRaise        = wire.DimmerRaise
	TryOnLookSet       = wire.TryOnLookSet
	TryOnChange        = wire.TryOnChange
	TryOnBar           = wire.TryOnBar
	TryOnItem          = wire.TryOnItem
	TryOnPutOn         = wire.TryOnPutOn
	LooksSave          = wire.LooksSave
	LooksRename        = wire.LooksRename
	LooksDuplicate     = wire.LooksDuplicate
	LookID             = wire.LookID
	LooksFavorite      = wire.LooksFavorite
	Mine               = wire.Mine
	UndoOf             = wire.UndoOf
	TryOn              = wire.TryOn
	TryOnLook          = wire.TryOnLook
	Conflict           = wire.Conflict
	LooksDescribe      = wire.LooksDescribe
	WatchMessage       = wire.WatchMessage
	FrameWatch         = wire.FrameWatch
	AckMessage         = wire.AckMessage
	Why                = wire.Why
	WhyLook            = wire.WhyLook
	WhyStep            = wire.WhyStep
	WhyFix             = wire.WhyFix
	Light              = wire.Light
	CalibrationTopic   = wire.CalibrationTopic
	CalAim             = wire.CalAim
	CalStart           = wire.CalStart
	CalNudge           = wire.CalNudge
	CalSet             = wire.CalSet
	CalSide            = wire.CalSide
	CalConfirm         = wire.CalConfirm
	CalOut             = wire.CalOut
	CalRestore         = wire.CalRestore
	CalPass            = wire.CalPass
	CalAt              = wire.CalAt
	CalPhoto           = wire.CalPhoto
	ScheduleTopic      = wire.ScheduleTopic
	SiteLocation       = wire.SiteLocation
	TimedLook          = wire.TimedLook
	TimedLookDraft     = wire.TimedLookDraft
	TimedStart         = wire.TimedStart
	TimedEnd           = wire.TimedEnd
	ScheduleNight      = wire.ScheduleNight
	AutomationChange   = wire.AutomationChange
	TimedRun           = wire.TimedRun
	TimedOff           = wire.TimedOff
	ScheduleSave       = wire.ScheduleSave
	ScheduleSwitch     = wire.ScheduleSwitch
	ScheduleRemove     = wire.ScheduleRemove
	ScheduleLocate     = wire.ScheduleLocate
	ShownLocation      = wire.ShownLocation
	ScheduleCheck      = wire.ScheduleCheck
	ScheduleCheckReply = wire.ScheduleCheckReply
	TimedSkip          = wire.TimedSkip
	ShowsTopic         = wire.ShowsTopic
	ShowView           = wire.ShowView
	ShowSavedInfo      = wire.ShowSavedInfo
	ShowDraftProblem   = wire.ShowDraftProblem
	ShowViewAct        = wire.ShowViewAct
	ShowViewCue        = wire.ShowViewCue
	ShowEditing        = wire.ShowEditing
	ShowEditOffers     = wire.ShowEditOffers
	ShowEditOffer      = wire.ShowEditOffer
	ShowEditRefusal    = wire.ShowEditRefusal
	RehearsalState     = wire.RehearsalState
	RehearsalClock     = wire.RehearsalClock
	ShowSet            = wire.ShowSet
	ShowCueAdd         = wire.ShowCueAdd
	ShowCueChange      = wire.ShowCueChange
	ShowCueMove        = wire.ShowCueMove
	ShowPart           = wire.ShowPart
	ShowActAdd         = wire.ShowActAdd
	ShowActChange      = wire.ShowActChange
	ShowUndo           = wire.ShowUndo
	ShowRedo           = wire.ShowRedo
	ShowDiscard        = wire.ShowDiscard
	ShowSave           = wire.ShowSave
	ShowSaveShown      = wire.ShowSaveShown
	ShowID             = wire.ShowID
	ShowPutOn          = wire.ShowPutOn
	Rehearse           = wire.Rehearse
)
