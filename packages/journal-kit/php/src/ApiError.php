<?php
declare(strict_types=1);

namespace JournalKit;

/** An error with an HTTP status and a stable machine-readable code (see contract.json → errors). */
final class ApiError extends \Exception
{
    public int $status;
    public string $errorCode;
    /** @var array<string,mixed> */
    public array $details;

    /** @param array<string,mixed> $details */
    public function __construct(int $status, string $code, string $message, array $details = [])
    {
        parent::__construct($message);
        $this->status = $status;
        $this->errorCode = $code;
        $this->details = $details;
    }
}
