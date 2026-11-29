package auth

import (
	"sync"
	"time"
)

// tokenTTL is how long a reserved token is kept before it can be handed out
// again by generateTokenHandler.
const tokenTTL = 7 * 24 * time.Hour

// tokenRegistry tracks recently generated tokens to avoid handing out
// duplicates within tokenTTL. It is memory-only and resets on restart.
type tokenRegistry struct {
	tokens sync.Map // token(string) -> reservedAt(time.Time)
	once   sync.Once
}

// reserve generates a token that is not currently reserved and stores it.
func (r *tokenRegistry) reserve() (string, error) {
	r.once.Do(func() { go r.housekeeping() })

	for {
		token, err := generateToken()
		if err != nil {
			return "", err
		}
		if _, loaded := r.tokens.LoadOrStore(token, time.Now()); !loaded {
			return token, nil
		}
	}
}

func (r *tokenRegistry) sweepExpired(now time.Time) {
	r.tokens.Range(func(key, value any) bool {
		if reservedAt, ok := value.(time.Time); ok && now.Sub(reservedAt) > tokenTTL {
			r.tokens.Delete(key)
		}
		return true
	})
}

// housekeeping periodically drops expired reservations.
func (r *tokenRegistry) housekeeping() {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()

	for range ticker.C {
		r.sweepExpired(time.Now())
	}
}
