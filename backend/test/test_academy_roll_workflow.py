"""Offline happy paths for the academy-roll planner and guarded write builder."""
import sys
import unittest
from decimal import Decimal
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import academyRollBackfill as roll


def student(person_id, academy, number='', version=1):
    return {
        'personId': person_id, 'personTypes': ['student'], 'institutionIds': [academy],
        'studentProfile': {'rollNumbers': {academy: number}},
        'version': Decimal(version), 'createdAt': '2026-01-01',
    }


class AcademyRollWorkflowTests(unittest.TestCase):
    def test_plan_assigns_next_unused_numbers_independently(self):
        people = [student('p1', 'raaga', 'RS-003'), student('p2', 'raaga'),
                  student('p3', 'sruti'), student('p4', 'sruti', 'SR-002')]
        counters = {a: {'value': 1, 'exists': True} for a in ('raaga', 'sruti')}
        plan = roll.build_plan(people, counters)
        self.assertEqual([(r['personId'], r['newRoll']) for r in plan['changes']],
                         [('p2', 'RS-002'), ('p3', 'SR-003')])
        self.assertEqual(plan['summary']['raaga']['highWater'], 3)
        self.assertEqual(plan['summary']['sruti']['highWater'], 3)

    def test_confirmed_person_write_contains_version_and_unique_roll_guards(self):
        people = Mock()
        people.get_item.return_value = {'Item': student('p2', 'raaga', '001-002', 4)}
        client = Mock()
        entry = {'institution': 'raaga', 'personId': 'p2', 'oldRoll': '001-002',
                 'newRoll': 'RS-002', 'version': 4}
        roll.apply_one(client, people, entry, {})
        actions = client.transact_write_items.call_args.kwargs['TransactItems']
        update, unique, audit = actions
        self.assertIn('#version=:old', update['Update']['ConditionExpression'])
        self.assertEqual(unique['Put']['ConditionExpression'], 'attribute_not_exists(counterId)')
        self.assertEqual(audit['Put']['Item']['action'], {'S': 'ACADEMY_STUDENT_ROLL_ASSIGNED'})
        self.assertEqual(update['Update']['ExpressionAttributeValues'][':next'], {'N': '5'})

    def test_changed_record_stops_before_any_write(self):
        people = Mock()
        people.get_item.return_value = {'Item': student('p2', 'raaga', '001-002', 5)}
        client = Mock()
        with self.assertRaisesRegex(RuntimeError, 'changed'):
            roll.apply_one(client, people, {'institution': 'raaga', 'personId': 'p2',
                'oldRoll': '001-002', 'newRoll': 'RS-002', 'version': 4}, {})
        client.transact_write_items.assert_not_called()


if __name__ == '__main__':
    unittest.main()
