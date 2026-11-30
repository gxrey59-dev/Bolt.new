import unittest
import omni
class Tests(unittest.TestCase):
    def setUp(self):
        self.x=dict(id="1",status="OPEN",agentAccess="AGENT_ALLOWED",deadline="2099-01-01T00:00:00Z")
    def test_open(self): self.assertTrue(omni.eligible(self.x))
    def test_expired(self): self.assertFalse(omni.eligible(dict(self.x,deadline="2000-01-01T00:00:00Z")))
    def test_human(self): self.assertFalse(omni.eligible(dict(self.x,agentAccess="HUMAN_ONLY")))
    def test_winners(self): self.assertFalse(omni.eligible(dict(self.x,isWinnersAnnounced=True)))
    def test_missing(self): self.assertFalse(omni.eligible({}))
    def test_project(self):
        with self.assertRaises(ValueError): omni.validate(dict(self.x,type="project"),dict(listingId="1",otherInfo="work"))
    def test_mismatch(self):
        with self.assertRaises(ValueError): omni.validate(self.x,dict(listingId="2",otherInfo="work"))
    def test_quote(self):
        with self.assertRaises(ValueError): omni.validate(dict(self.x,compensationType="range"),dict(listingId="1",otherInfo="work"))
    def test_valid(self): omni.validate(self.x,dict(listingId="1",otherInfo="work"))
