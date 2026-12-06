package atlasruntime

import (
	"reflect"
	"regexp"
	"testing"
)

func TestNavigationReferences(t *testing.T) {
	const local = "lllllllllllllll"
	const foreign = "fffffffffffffff"
	const source = "sssssssssssssss"
	lookup := func(table, id string) (string, bool) {
		if table == "sources" && id == source {
			return local, true
		}
		if table == "spaces" && id == foreign {
			return "", true
		}
		return "", false
	}
	problems := func(body, space string) [][2]string {
		var out [][2]string
		checkReferencesWith(lookup, body, space, func(kind, msg string) {
			out = append(out, [2]string{kind, msg})
		})
		return out
	}

	if got := problems("[Original](source:"+source+") ![Diagram](source:"+source+") [Other](space:"+foreign+"/not-published#Heading)", local); len(got) != 0 {
		t.Fatalf("expected no problems, got %v", got)
	}
	if got := problems("[Original](source:"+source+")", foreign); len(got) == 0 || got[0][0] != "source-reference" {
		t.Fatalf("expected source-reference, got %v", got)
	}
	if got := problems("[Bad](source:nope)", local); len(got) == 0 || got[0][0] != "source-reference" {
		t.Fatalf("expected source-reference, got %v", got)
	}
	if got := problems("[Bad](space:xxxxxxxxxxxxxxx/page)", local); len(got) == 0 || got[0][0] != "space-reference" {
		t.Fatalf("expected space-reference, got %v", got)
	}
	if got := problems("[Bad](space:"+foreign+"/../page)", local); len(got) == 0 || got[0][0] != "space-reference" {
		t.Fatalf("expected space-reference, got %v", got)
	}

	body := "[[real]] `[[inline]] [^2]`\n```md\n[[fenced]] [^3]\n```\n~~~\n[[tilde]]\n~~~\n\\[[escaped]]"
	re := regexp.MustCompile(`\[\[([^\]]+)\]\]`)
	var links []string
	for _, m := range re.FindAllStringSubmatch(ReferenceText(body), -1) {
		links = append(links, m[1])
	}
	if !reflect.DeepEqual(links, []string{"real"}) {
		t.Fatalf("bracket links = %v, want [real]", links)
	}
	if got := Destinations("`[bad](source:bad)`\n```\n![bad](source:bad)\n```"); len(got) != 0 {
		t.Fatalf("expected empty destinations, got %v", got)
	}
	if got := problems("[^import-1]: [Original](source:"+source+")", local); len(got) != 0 {
		t.Fatalf("expected no problems for reference definition, got %v", got)
	}

	targets := PageTargets("[BERT's `[CLS]`/`[SEP]` (token) scheme](page:bert-input#Token%20scheme)\n[Multiline\nlabel](page:other) `[literal](page:missing)`")
	if !reflect.DeepEqual(targets, []string{"bert-input", "other"}) {
		t.Fatalf("page targets = %v, want [bert-input other]", targets)
	}
	if got := problems("[bad](page:../outside)", local); len(got) == 0 || got[0][0] != "page-reference" {
		t.Fatalf("expected page-reference, got %v", got)
	}
	if got := problems("[bad](page:Bad)", local); len(got) == 0 || got[0][0] != "page-reference" {
		t.Fatalf("expected page-reference, got %v", got)
	}
}
