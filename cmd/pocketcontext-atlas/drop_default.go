//go:build !linux || !atlas_drop

package main

func runDrop([]string) (bool, int) { return false, 0 }
