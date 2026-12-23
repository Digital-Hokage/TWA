<?php
declare(strict_types=1);

namespace JournalKit\Support;

use JournalKit\ApiError;

/**
 * Checks an uploaded image by its bytes and removes metadata that can identify people or places
 * (EXIF incl. GPS, XMP, IPTC, comments, PNG text chunks) without re-encoding, so no image
 * extension (GD/Imagick) is needed. A JPEG's orientation flag is kept in a minimal EXIF block so
 * phone photos stay upright.
 */
final class ImageSanitizer
{
    /** @return array{bytes:string,ext:string,width:int,height:int} */
    public static function sanitize(string $bytes, int $maxPixels = 60000000): array
    {
        $type = self::sniff($bytes);
        if ($type === null) {
            throw new ApiError(415, 'unsupported_media_type', 'Upload a JPEG, PNG or WebP image. The file content is not one of these.');
        }
        $clean = $type === 'jpg' ? self::jpeg($bytes) : ($type === 'png' ? self::png($bytes) : self::webp($bytes));
        $info = @getimagesizefromstring($clean);
        if (!$info || $info[0] < 1 || $info[1] < 1) {
            throw new ApiError(422, 'validation_failed', 'The image could not be read. Export it again and retry.', ['fields' => [['path' => '$body', 'message' => 'Unreadable image.']]]);
        }
        if ($info[0] * $info[1] > $maxPixels) {
            throw new ApiError(422, 'validation_failed', 'The image is too large. Resize it to at most 6000 × 6000 pixels.', ['fields' => [['path' => '$body', 'message' => 'Too many pixels.']]]);
        }
        return ['bytes' => $clean, 'ext' => $type, 'width' => (int)$info[0], 'height' => (int)$info[1]];
    }

    public static function sniff(string $b): ?string
    {
        if (strncmp($b, "\xFF\xD8\xFF", 3) === 0) return 'jpg';
        if (strncmp($b, "\x89PNG\r\n\x1A\n", 8) === 0) return 'png';
        if (strlen($b) > 16 && substr($b, 0, 4) === 'RIFF' && substr($b, 8, 4) === 'WEBP') return 'webp';
        return null;
    }

    private static function bad(): ApiError
    {
        return new ApiError(422, 'validation_failed', 'The image file is damaged or truncated.', ['fields' => [['path' => '$body', 'message' => 'Malformed image.']]]);
    }

    /** Keep JFIF (APP0), ICC colour (APP2), Adobe (APP14) and all image data; drop APP1/3–13/15 and comments. */
    private static function jpeg(string $b): string
    {
        $out = '';
        $pos = 2;
        $len = strlen($b);
        $orientation = 1;
        while ($pos + 4 <= $len) {
            if ($b[$pos] !== "\xFF") throw self::bad();
            $marker = ord($b[$pos + 1]);
            if ($marker === 0xFF) { $pos++; continue; }               // fill byte
            if ($marker === 0xD8 || ($marker >= 0xD0 && $marker <= 0xD7) || $marker === 0x01) { $out .= substr($b, $pos, 2); $pos += 2; continue; }
            if ($marker === 0xD9) { $out .= "\xFF\xD9"; break; }
            $segLen = (ord($b[$pos + 2]) << 8) | ord($b[$pos + 3]);
            if ($segLen < 2 || $pos + 2 + $segLen > $len) throw self::bad();
            $seg = substr($b, $pos, 2 + $segLen);
            if ($marker === 0xDA) {                                     // start of scan: rest is image data
                // EXIF belongs straight after SOI, where viewers look for it.
                return "\xFF\xD8" . ($orientation !== 1 ? self::exifOrientation($orientation) : '') . $out . substr($b, $pos);
            }
            if ($marker === 0xE1) {
                $o = self::readOrientation(substr($seg, 4));
                if ($o !== null) $orientation = $o;
            }
            $drop = $marker === 0xE1 || ($marker >= 0xE3 && $marker <= 0xED) || $marker === 0xEF || $marker === 0xFE;
            if (!$drop) $out .= $seg;
            $pos += 2 + $segLen;
        }
        throw self::bad();
    }

    private static function readOrientation(string $app1): ?int
    {
        if (strncmp($app1, "Exif\0\0", 6) !== 0) return null;
        $t = substr($app1, 6);
        if (strlen($t) < 8) return null;
        $le = substr($t, 0, 2) === 'II';
        $u16 = static fn(int $o) => strlen($t) >= $o + 2 ? unpack($le ? 'v' : 'n', substr($t, $o, 2))[1] : 0;
        $u32 = static fn(int $o) => strlen($t) >= $o + 4 ? unpack($le ? 'V' : 'N', substr($t, $o, 4))[1] : 0;
        $ifd = $u32(4);
        $n = $u16($ifd);
        for ($i = 0; $i < $n && $i < 200; $i++) {
            $e = $ifd + 2 + $i * 12;
            if ($u16($e) === 0x0112) {
                $v = $u16($e + 8);
                return $v >= 1 && $v <= 8 ? $v : null;
            }
        }
        return null;
    }

    /** A minimal big-endian EXIF APP1 holding only the Orientation tag. */
    private static function exifOrientation(int $o): string
    {
        $tiff = 'MM' . pack('n', 42) . pack('N', 8) . pack('n', 1) . pack('nnN', 0x0112, 3, 1) . pack('n', $o) . "\0\0" . pack('N', 0);
        $payload = "Exif\0\0" . $tiff;
        return "\xFF\xE1" . pack('n', strlen($payload) + 2) . $payload;
    }

    /** Drop text, time and EXIF chunks; keep everything that affects pixels and colour. */
    private static function png(string $b): string
    {
        $out = substr($b, 0, 8);
        $pos = 8;
        $len = strlen($b);
        while ($pos + 12 <= $len) {
            $n = unpack('N', substr($b, $pos, 4))[1];
            $type = substr($b, $pos + 4, 4);
            if ($n > $len - $pos - 12) throw self::bad();
            $chunk = substr($b, $pos, 12 + $n);
            if (!in_array($type, ['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME'], true)) $out .= $chunk;
            $pos += 12 + $n;
            if ($type === 'IEND') return $out;
        }
        throw self::bad();
    }

    /** Drop EXIF and XMP chunks and clear their flags in VP8X. */
    private static function webp(string $b): string
    {
        $pos = 12;
        $len = strlen($b);
        $chunks = '';
        while ($pos + 8 <= $len) {
            $type = substr($b, $pos, 4);
            $n = unpack('V', substr($b, $pos + 4, 4))[1];
            $size = 8 + $n + ($n & 1);
            if ($pos + 8 + $n > $len) throw self::bad();
            $chunk = substr($b, $pos, min($size, $len - $pos));
            if ($type === 'VP8X' && strlen($chunk) >= 9) {
                $chunk[8] = chr(ord($chunk[8]) & ~0x0C);           // clear EXIF (0x08) and XMP (0x04) flags
            }
            if ($type !== 'EXIF' && $type !== 'XMP ') $chunks .= $chunk;
            $pos += $size;
        }
        if ($chunks === '') throw self::bad();
        return 'RIFF' . pack('V', 4 + strlen($chunks)) . 'WEBP' . $chunks;
    }
}
