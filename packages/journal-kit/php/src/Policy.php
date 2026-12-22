<?php
declare(strict_types=1);

namespace JournalKit;

/** Publishing rules: what counts as sensitive, who wrote a revision, and when a human review is required. */
final class Policy
{
    private Site $site;
    private Contract $contract;

    public function __construct(Site $site, Contract $contract)
    {
        $this->site = $site;
        $this->contract = $contract;
    }

    /**
     * Sensitive (reported as health_content): flagged by the author, a layout that is always sensitive,
     * or a topic the site marks as sensitive.
     * @param array<string,mixed> $content
     */
    public function isSensitive(array $content): bool
    {
        $layout = (string)($content['layout'] ?? '');
        return !empty($content['health_content'])
            || ($layout !== '' && !empty($this->contract->layout($layout)['always_sensitive']))
            || (bool)array_intersect($content['topics'] ?? [], $this->site->sensitiveTopicIds());
    }

    /**
     * Agent-written: an agent credential submitted it, or a human/portal credential relays text that
     * names an agent author in submitted_by.agent.
     * @param array<string,mixed> $actor
     * @param array<string,mixed> $meta
     */
    public static function agentWritten(array $actor, array $meta): bool
    {
        return $actor['type'] === 'agent' || !empty($meta['submitted_by']['agent']);
    }

    /**
     * @param array<string,mixed> $post
     * @param array<string,mixed> $content
     * @return array{required:bool,health_content:bool,policy:string,reason:string}
     */
    public function reviewRequirement(array $post, array $content): array
    {
        $policy = $this->site->reviewPolicy();
        $sensitive = $this->isSensitive($content);
        $agent = (bool)$post['agent_involved'];
        $kind = $this->site->sensitiveCopy()['badge'] ?? 'health or safety';
        $required = $agent && ($policy === 'all_agent' || $sensitive);
        $reason = !$agent ? 'Written by human editors; no extra review step is required.'
            : ($sensitive ? "Agent-written $kind content must be approved by a human editor before publication."
                : ($required ? 'Agent-written content must be approved by a human editor before publication.' : 'Not required by the current review policy.'));
        return ['required' => $required, 'health_content' => $sensitive, 'policy' => $policy, 'reason' => $reason];
    }
}
