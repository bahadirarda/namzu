//! The swap, the rollback and the leftover sweep against an in-memory tree.

use namzu_updater_core::fs::{ALWAYS, FakeClock, Fs, MemFs};
use namzu_updater_core::gc;
use namzu_updater_core::message::Failure;
use namzu_updater_core::plan::{Rollback, Step, SwapPlan, decide_rollback};
use namzu_updater_core::state::{Phase, State};
use namzu_updater_core::swap::{
    self, RENAME_ATTEMPTS, RENAME_DELAY_MS, SwapOutcome, execute, roll_back_after_launch,
};
use namzu_updater_core::wait::{self, WaitAction};

const INSTALL: &str = "/p/Namzu";
const STAGED: &str = "/p/Namzu.update-2.0.0";

fn plan() -> SwapPlan {
    SwapPlan::new(INSTALL, STAGED, "2.0.0").unwrap()
}

fn tree() -> MemFs {
    MemFs::new().app(INSTALL).app(STAGED)
}

fn note(fs: &MemFs) -> State {
    State::from_json(&fs.read_to_string(&plan().state_file).unwrap()).unwrap()
}

#[test]
fn a_swap_moves_the_old_aside_and_the_new_in() {
    let mut fs = tree();
    let mut clock = FakeClock::default();
    let mut seen = Vec::new();
    let out = execute(&mut fs, &mut clock, &plan(), 5, &mut |s| seen.push(s));
    assert_eq!(out, SwapOutcome::Swapped);
    assert_eq!(seen, [Step::MoveAside, Step::PutInPlace, Step::Verify]);
    assert_eq!(
        fs.rename_log,
        [
            (INSTALL.to_string(), "/p/Namzu.old-2.0.0".to_string()),
            (STAGED.to_string(), INSTALL.to_string()),
        ]
    );
    assert!(fs.exists("/p/Namzu.old-2.0.0/Namzu.exe"));
    assert!(fs.exists("/p/Namzu/resources/app.asar"));
    assert!(!fs.exists(STAGED));
    assert_eq!(note(&fs).phase, Phase::Done);
    assert!(clock.slept.is_empty(), "nothing was busy, nothing waited");
}

#[test]
fn the_note_says_swapping_before_anything_moves() {
    // The first rename is refused for good; the note was written before it.
    let mut fs = tree().busy(INSTALL, ALWAYS);
    let mut clock = FakeClock::default();
    execute(&mut fs, &mut clock, &plan(), 5, &mut |_| {});
    assert_eq!(fs.attempts[0].0, INSTALL);
    assert_eq!(note(&fs).started_at, 5);
}

#[test]
fn a_busy_folder_is_retried_then_succeeds() {
    let mut fs = tree().busy(INSTALL, 3);
    let mut clock = FakeClock::default();
    let out = execute(&mut fs, &mut clock, &plan(), 0, &mut |_| {});
    assert_eq!(out, SwapOutcome::Swapped);
    assert_eq!(clock.slept, vec![RENAME_DELAY_MS; 3]);
}

#[test]
fn a_folder_that_stays_busy_is_not_applied_and_nothing_moved() {
    let mut fs = tree().busy(INSTALL, ALWAYS);
    let mut clock = FakeClock::default();
    let out = execute(&mut fs, &mut clock, &plan(), 0, &mut |_| {});
    assert_eq!(out, SwapOutcome::NotApplied(Failure::MoveAsideFailed));
    assert_eq!(fs.attempts.len() as u32, RENAME_ATTEMPTS);
    assert!(fs.rename_log.is_empty());
    assert!(fs.exists("/p/Namzu/Namzu.exe"));
    assert_eq!(note(&fs).phase, Phase::RolledBack);
    // The wait is bounded: 19 pauses between 20 tries.
    assert_eq!(clock.now, RENAME_DELAY_MS * (RENAME_ATTEMPTS as u64 - 1));
}

#[test]
fn a_staged_folder_that_will_not_move_puts_the_old_one_back() {
    let mut fs = tree().busy(STAGED, ALWAYS);
    let mut clock = FakeClock::default();
    let out = execute(&mut fs, &mut clock, &plan(), 0, &mut |_| {});
    assert_eq!(out, SwapOutcome::RolledBack(Failure::PutInPlaceFailed));
    assert!(fs.exists("/p/Namzu/Namzu.exe"), "the old copy is back");
    assert!(!fs.exists("/p/Namzu.old-2.0.0"));
    assert!(fs.exists(STAGED), "the staged copy is untouched");
    assert_eq!(note(&fs).phase, Phase::RolledBack);
}

#[test]
fn a_new_folder_that_fails_its_check_is_put_aside_and_the_old_one_returns() {
    let mut fs = MemFs::new()
        .app(INSTALL)
        .dir(STAGED)
        .file("/p/Namzu.update-2.0.0/Namzu.exe", 0)
        .file("/p/Namzu.update-2.0.0/resources/app.asar", 9);
    let mut clock = FakeClock::default();
    let out = execute(&mut fs, &mut clock, &plan(), 0, &mut |_| {});
    assert!(matches!(
        out,
        SwapOutcome::RolledBack(Failure::VerifyFailed(_))
    ));
    assert!(fs.exists("/p/Namzu.failed-2.0.0"));
    assert_eq!(fs.file_size("/p/Namzu/Namzu.exe"), Some(150_000_000));
}

#[test]
fn when_the_old_folder_cannot_come_back_the_outcome_is_manual() {
    // The second rename fails, and so does the one that would undo the first.
    let mut fs = tree()
        .busy(STAGED, ALWAYS)
        .busy("/p/Namzu.old-2.0.0", ALWAYS);
    let mut clock = FakeClock::default();
    let out = execute(&mut fs, &mut clock, &plan(), 0, &mut |_| {});
    assert!(matches!(
        out,
        SwapOutcome::Manual(Failure::ManualRequired(_))
    ));
}

#[test]
fn a_new_app_that_dies_rolls_back_to_the_old_folder() {
    let mut fs = tree();
    let mut clock = FakeClock::default();
    assert_eq!(
        execute(&mut fs, &mut clock, &plan(), 0, &mut |_| {}),
        SwapOutcome::Swapped
    );
    let out = roll_back_after_launch(&mut fs, &mut clock, &plan(), 0);
    assert_eq!(out, SwapOutcome::RolledBack(Failure::NewAppDied));
    assert!(fs.exists("/p/Namzu.failed-2.0.0/Namzu.exe"));
    assert!(fs.exists("/p/Namzu/Namzu.exe"));
    assert!(!fs.exists("/p/Namzu.old-2.0.0"));
}

#[test]
fn the_rollback_table() {
    assert_eq!(decide_rollback(Step::MoveAside), Rollback::NothingToUndo);
    assert_eq!(decide_rollback(Step::PutInPlace), Rollback::RenameBack);
    assert_eq!(
        decide_rollback(Step::Verify),
        Rollback::DiscardNewThenRenameBack
    );
    assert_eq!(
        decide_rollback(Step::Launch),
        Rollback::DiscardNewThenRenameBack
    );
}

#[test]
fn recovery_leaves_no_note_to_act_on_twice() {
    let mut fs = MemFs::new().app("/p/Namzu.old-2.0.0").app(STAGED);
    let state = State::new(&plan(), Phase::Swapping, 1);
    let mut fs2 = fs.clone().text(&plan().state_file, &state.to_json());
    let mut clock = FakeClock::default();
    let first = swap::recover(&mut fs2, &mut clock, INSTALL);
    assert!(first.result.is_some());
    let second = swap::recover(&mut fs2, &mut clock, INSTALL);
    assert!(second.result.is_none(), "the note now says rolled-back");
    // And with no note at all there is nothing to do.
    assert!(swap::recover(&mut fs, &mut clock, INSTALL).result.is_none());
}

#[test]
fn the_wait_policy() {
    assert_eq!(wait::decide(0, 0, None), WaitAction::Done);
    assert_eq!(wait::decide(14_999, 2, None), WaitAction::Poll);
    assert_eq!(wait::decide(15_000, 2, None), WaitAction::Terminate);
    assert_eq!(wait::decide(16_000, 2, Some(15_000)), WaitAction::Poll);
    assert_eq!(wait::decide(20_000, 1, Some(15_000)), WaitAction::GiveUp);
    assert_eq!(wait::decide(20_000, 0, Some(15_000)), WaitAction::Done);
    // Whatever happened before, thirty seconds is the end.
    assert_eq!(wait::decide(30_000, 1, None), WaitAction::GiveUp);
}

#[test]
fn leftovers_are_found_by_name_and_version() {
    let names: Vec<String> = [
        "Namzu",
        "Namzu.old-0.9.0",
        "Namzu.failed-1.0.0",
        "Namzu.staging",
        "Namzu.update-0.9.0",
        "Namzu.update-1.0.0",
        "Namzu.update-1.0.1",
        "Namzu.swap-state.json",
        "NamzuOther.old-1",
        "Other",
    ]
    .map(String::from)
    .to_vec();
    let mut found = gc::leftovers(&names, "Namzu", "1.0.0");
    found.sort();
    assert_eq!(
        found,
        [
            "Namzu.failed-1.0.0",
            "Namzu.old-0.9.0",
            "Namzu.staging",
            "Namzu.update-0.9.0",
            "Namzu.update-1.0.0",
        ]
    );
}

#[test]
fn the_sweep_removes_what_it_can_and_waits_for_a_recovery() {
    let mut fs = MemFs::new()
        .app(INSTALL)
        .app("/p/Namzu.old-1.9.0")
        .app("/p/Namzu.failed-1.8.0");
    let report = gc::collect(&mut fs, INSTALL, "2.0.0");
    assert_eq!(report.removed.len(), 2);
    assert!(fs.exists(INSTALL));

    let state = State::new(&plan(), Phase::Swapping, 1);
    let mut fs = MemFs::new()
        .app("/p/Namzu.old-2.0.0")
        .text(&plan().state_file, &state.to_json());
    let report = gc::collect(&mut fs, INSTALL, "2.0.0");
    assert!(report.removed.is_empty(), "the old folder is the only copy");
    assert!(fs.exists("/p/Namzu.old-2.0.0"));
}

#[test]
fn a_failed_copy_left_by_an_earlier_attempt_does_not_block_the_rollback() {
    let mut fs = MemFs::new()
        .app(INSTALL)
        .dir(STAGED)
        .file("/p/Namzu.update-2.0.0/Namzu.exe", 0)
        .file("/p/Namzu.update-2.0.0/resources/app.asar", 9)
        .app("/p/Namzu.failed-2.0.0");
    let mut clock = FakeClock::default();
    let out = execute(&mut fs, &mut clock, &plan(), 0, &mut |_| {});
    assert!(matches!(
        out,
        SwapOutcome::RolledBack(Failure::VerifyFailed(_))
    ));
    assert_eq!(fs.file_size("/p/Namzu/Namzu.exe"), Some(150_000_000));
}
