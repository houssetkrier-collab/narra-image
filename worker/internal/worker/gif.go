package worker

import "errors"

// Check the GIF block structure and count complete frames without decoding
// every frame into memory. The original bytes are preserved for playback.
func validateAnimatedGIF(data []byte) error {
	invalid := errors.New("渠道未返回有效的 GIF 动图")
	if len(data) < 13 || (string(data[:6]) != "GIF87a" && string(data[:6]) != "GIF89a") {
		return invalid
	}
	offset := 13 + gifColorTableBytes(data[10])
	frames := 0
	for offset < len(data) {
		switch data[offset] {
		case 0x21: // extension: skip block label and sub-blocks
			offset += 2
		case 0x2c: // image descriptor: packed field, color table, LZW code size
			if len(data)-offset < 10 {
				return invalid
			}
			offset += 11 + gifColorTableBytes(data[offset+9])
			frames++
		case 0x3b: // trailer
			if frames < 2 {
				return errors.New("渠道只返回了单帧 GIF")
			}
			return nil
		default:
			return invalid
		}
		for {
			if offset >= len(data) {
				return invalid
			}
			size := int(data[offset])
			offset++
			if size == 0 {
				break
			}
			offset += size
		}
	}
	return invalid
}

func gifColorTableBytes(packed byte) int {
	if packed&0x80 == 0 {
		return 0
	}
	return 3 * (2 << (packed & 7))
}
