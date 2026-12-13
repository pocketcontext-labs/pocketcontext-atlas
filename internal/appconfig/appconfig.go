// Package appconfig constructs the Atlas runtime on pocketcontext-core.
package appconfig

import (
	"net/http"
	"net/url"
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"github.com/pocketcontext-labs/pocketcontext-core/appidentity"
	"github.com/pocketcontext-labs/pocketcontext-core/appserver"
	"github.com/pocketcontext-labs/pocketcontext-core/profiles"

	assets "github.com/pocketcontext-labs/pocketcontext-atlas"
	"github.com/pocketcontext-labs/pocketcontext-atlas/internal/atlaspolicy"
	"github.com/pocketcontext-labs/pocketcontext-atlas/internal/atlasruntime"
	"github.com/pocketcontext-labs/pocketcontext-atlas/internal/buildinfo"
	"github.com/pocketcontext-labs/pocketcontext-atlas/internal/pocketcontext/server"
)

// Identity is Atlas's validated identity.
var Identity appidentity.Identity = atlaspolicy.Identity

// Runtime is the one validated runtime of this process.
var Runtime = mustRuntime()

// Profiles is this application's private profile registry.
var Profiles *profiles.Store = Runtime.Profiles()

// Hooks returns the Atlas product code at each point the server diverges.
func Hooks() appserver.Hooks {
	return appserver.Hooks{
		Register: func(app core.App, ctx appserver.RegisterContext) error {
			atlasruntime.Register(app)
			if ctx.Project != nil {
				atlasruntime.RegisterWakeStream(app, ctx.Project.Cache)
			} else {
				atlasruntime.RegisterWakeStream(app, "")
			}
			data, err := assets.Assets.ReadFile("server.json")
			if err != nil {
				return err
			}
			server.RegisterDatabaseBytes(app, data, ctx.LivePath)
			return nil
		},
		MCPRedirectExceptions: atlasruntime.MCPRedirectExceptions,
	}
}

func mustRuntime() *appserver.Runtime {
	rt, err := NewRuntime(Hooks(), atlaspolicy.Policy())
	if err != nil {
		panic(err)
	}
	return rt
}

func NewRuntime(hooks appserver.Hooks, policy appserver.Policy) (*appserver.Runtime, error) {
	return appserver.New(appserver.Config{
		Identity: atlaspolicy.Identity, Version: buildinfo.Version, Commit: buildinfo.Commit, Assets: assets.Assets,
		Policy: policy, Hooks: hooks, Text: atlaspolicy.Text,
	})
}

// KnownApp reports whether an app id belongs to this application or an earlier
// release of it. An earlier id may be diagnosed and stopped, never adopted.
func KnownApp(app string) bool {
	return app == Identity.AppID || slices.Contains(Identity.LegacyAppIDs, app)
}

// ValidatedMCPPublicRequest identifies a request that passed the configured
// public host and origin boundary. A client or forwarded header cannot supply it.
func ValidatedMCPPublicRequest(r *http.Request) bool {
	origin, ok := appserver.PublicOrigin(r)
	if !ok || !appserver.IsPublicRequest(r) {
		return false
	}
	u, err := url.Parse(origin)
	if err != nil || strings.TrimSuffix(r.Host, ":443") != u.Host {
		return false
	}
	return r.Header.Get("Origin") == "" || r.Header.Get("Origin") == origin
}
