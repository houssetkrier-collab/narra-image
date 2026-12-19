package worker

import (
	"bytes"
	"image"
	"image/color"
	"image/gif"
	"testing"
)

func TestValidateAnimatedGIF(t *testing.T) {
	palette := color.Palette{color.White, color.Black}
	first := image.NewPaletted(image.Rect(0, 0, 2, 2), palette)
	second := image.NewPaletted(first.Rect, palette)
	second.SetColorIndex(0, 0, 1)
	var animation bytes.Buffer
	if err := gif.EncodeAll(&animation, &gif.GIF{
		Image: []*image.Paletted{first, second},
		Delay: []int{25, 25},
	}); err != nil {
		t.Fatal(err)
	}
	if err := validateAnimatedGIF(animation.Bytes()); err != nil {
		t.Fatal(err)
	}
	var still bytes.Buffer
	if err := gif.Encode(&still, first, nil); err != nil {
		t.Fatal(err)
	}
	if err := validateAnimatedGIF(still.Bytes()); err == nil {
		t.Fatal("single-frame GIF passed animation validation")
	}
	if err := validateAnimatedGIF(animation.Bytes()[:animation.Len()-1]); err == nil {
		t.Fatal("truncated GIF passed animation validation")
	}
}
