<?php
/**
 * journal-kit PHP core — autoloader (PSR-4: JournalKit\ → src/).
 * No Composer needed: `require 'vendor/journal-kit/php/autoload.php';` from the site's front controller.
 * Requires PHP 8.0+ with json and mbstring.
 */
declare(strict_types=1);

spl_autoload_register(static function (string $class): void {
    if (strncmp($class, 'JournalKit\\', 11) !== 0) {
        return;
    }
    $file = __DIR__ . '/src/' . str_replace('\\', '/', substr($class, 11)) . '.php';
    if (is_file($file)) {
        require $file;
    }
});
