package atlasruntime

import (
	"regexp"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// ReferenceText masks Markdown code fences, inline code spans, and backslash
// escapes with spaces (preserving line breaks) so references in literal
// examples never become publication dependencies. Kept in step with
// internal/client/references.go.
func ReferenceText(body string) string {
	b := []byte(body)
	mask := func(start, end int) {
		for i := start; i < end; i++ {
			if b[i] != '\n' && b[i] != '\r' {
				b[i] = ' '
			}
		}
	}
	fence := byte(0)
	width := 0
	for start := 0; start < len(b); {
		end := strings.IndexByte(body[start:], '\n')
		if end < 0 {
			end = len(b)
		} else {
			end += start + 1
		}
		raw := body[start:end]
		line := strings.TrimLeft(raw, " ")
		indent := len(raw) - len(line)
		n := 0
		if len(line) > 0 && (line[0] == '`' || line[0] == '~') {
			for n < len(line) && line[n] == line[0] {
				n++
			}
		}
		if fence != 0 {
			mask(start, end)
			if indent <= 3 && n >= width && len(line) > 0 && line[0] == fence && strings.TrimSpace(line[n:]) == "" {
				fence = 0
			}
		} else if indent <= 3 && n >= 3 {
			fence = line[0]
			width = n
			mask(start, end)
		}
		start = end
	}
	for i := 0; i < len(b); {
		if b[i] == '\\' && i+1 < len(b) {
			mask(i, i+2)
			i += 2
			continue
		}
		if b[i] != '`' {
			i++
			continue
		}
		n := 1
		for i+n < len(b) && b[i+n] == '`' {
			n++
		}
		end := -1
		for j := i + n; j < len(b); {
			if b[j] != '`' {
				j++
				continue
			}
			k := 1
			for j+k < len(b) && b[j+k] == '`' {
				k++
			}
			if k == n {
				end = j + k
				break
			}
			j += k
		}
		if end >= 0 {
			mask(i, end)
			i = end
		} else {
			i += n
		}
	}
	return string(b)
}

var (
	refDestPattern  = regexp.MustCompile(`(?m)(?:\]\(\s*<?|^ {0,3}\[[^\]\n]+\]:\s*<?)((?:source|space|page):[^\s<>)]*)`)
	pageRefPattern  = regexp.MustCompile(`^page:([a-z0-9]+(?:-[a-z0-9]+)*)(?:#[^\s<>]*)?$`)
	srcRefPattern   = regexp.MustCompile(`^source:([a-z0-9]{15})$`)
	spaceRefPattern = regexp.MustCompile(`^space:([a-z0-9]{15})/([a-z0-9]+(?:-[a-z0-9]+)*)(?:#[^\s<>]*)?$`)
)

// Destinations extracts source:, space:, and page: link destinations outside code.
func Destinations(body string) []string {
	matches := refDestPattern.FindAllStringSubmatch(ReferenceText(body), -1)
	out := make([]string, 0, len(matches))
	for _, m := range matches {
		out = append(out, m[1])
	}
	return out
}

// PageTargets returns valid local page: slugs referenced in body.
func PageTargets(body string) []string {
	var out []string
	for _, d := range Destinations(body) {
		m := pageRefPattern.FindStringSubmatch(d)
		if m != nil && len(m[1]) <= 150 {
			out = append(out, m[1])
		}
	}
	return out
}

type recordFinder interface {
	FindRecordById(collectionNameOrId string, recordId string, optFilters ...func(q any) error) (*core.Record, error)
}

// CheckReferences validates source:, page:, and space: references against app.
func CheckReferences(app core.App, body, space string, report func(kind, message string)) {
	checkReferencesWith(func(table, id string) (string, bool) {
		rec, err := app.FindRecordById(table, id)
		if err != nil || rec == nil {
			return "", false
		}
		return rec.GetString("space"), true
	}, body, space, report)
}

func checkReferencesWith(lookup func(table, id string) (string, bool), body, space string, report func(kind, message string)) {
	for _, destination := range Destinations(body) {
		if strings.HasPrefix(destination, "source:") {
			m := srcRefPattern.FindStringSubmatch(destination)
			if m == nil {
				report("source-reference", "Invalid source reference: "+destination)
				continue
			}
			recSpace, ok := lookup("sources", m[1])
			if !ok || recSpace != space {
				report("source-reference", "Source reference not found in this space: "+m[1])
			}
		} else if strings.HasPrefix(destination, "page:") {
			m := pageRefPattern.FindStringSubmatch(destination)
			if m == nil || len(m[1]) > 150 {
				report("page-reference", "Invalid page reference: "+destination)
			}
		} else {
			m := spaceRefPattern.FindStringSubmatch(destination)
			if m == nil || len(m[2]) > 150 {
				report("space-reference", "Invalid space reference: "+destination)
				continue
			}
			if _, ok := lookup("spaces", m[1]); !ok {
				report("space-reference", "Navigation space not found: "+m[1])
			}
		}
	}
}
