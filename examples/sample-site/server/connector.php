<?php
/** Sample connector API front controller (deployed as connector/index.php): {api}/... → journal-kit. */
declare(strict_types=1);

define('SAMPLE_JOURNAL', 1);
require __DIR__ . '/lib/bootstrap.php';

use JournalKit\ApiError;
use JournalKit\Http\Request;
use JournalKit\Http\Response;

try {
    sample_kit()->handleApi(Request::fromGlobals())->send();
} catch (ApiError $e) {
    Response::error($e, 'kestrel-makers')->send();
} catch (Throwable $e) {
    error_log('[sample-journal] ' . get_class($e) . ': ' . $e->getMessage());
    Response::internalError()->send();
}
